// Syncs Xbox games (console and Xbox PC app) with playtime via OpenXBL (xbl.io),
// a third-party Xbox Live API. Three requests per sync; the free tier allows 150 an hour.
// Endpoints as used by github.com/willbradshaw/gameplot and github.com/MichelleFindlay/XP-Ledger.
//
// XBOX_API_KEY doesn't expire:
//   1. Go to https://xbl.io and sign in with your Microsoft (Xbox) account.
//   2. On your profile page, create an API key and copy it.
//   3. Paste it into XBOX_API_KEY in .env.local.
// Not every game reports playtime: those show their last-played date only.
import { loadEnv, requireEnv, writePlatform, downloadCover, toIso } from './lib.mjs';

loadEnv();
const key = requireEnv('XBOX_API_KEY', 'See the steps at the top of scripts/games/sync-xbox.mjs.');

async function xbl(endpoint, body) {
  const res = await fetch(`https://xbl.io/api/v2/${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'X-Authorization': key,
      Accept: 'application/json',
      'Accept-Language': 'en-US', // OpenXBL rejects fetch's default "*".
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403) {
    console.error('OpenXBL rejected XBOX_API_KEY. Check it on your xbl.io profile page.');
    process.exit(1);
  }
  if (res.status === 429) {
    console.error('OpenXBL rate limit reached (150 requests an hour on the free tier). Try again later.');
    process.exit(1);
  }
  if (!res.ok) throw new Error(`OpenXBL ${endpoint} failed: ${res.status} ${res.statusText}`);
  const data = await res.json();
  return data && 'content' in data && 'code' in data ? data.content : data; // Some replies are wrapped.
}

const account = await xbl('account');
const xuid = account.profileUsers?.[0]?.id;
if (!xuid) throw new Error('OpenXBL returned no Xbox profile for this key.');

const history = await xbl(`player/titleHistory/${xuid}`);
const titles = (history.titles ?? []).filter((t) => t.type === 'Game');

// Playtime for every game in batched requests.
const minutes = new Map();
const ids = titles.map((t) => String(t.titleId));
for (let i = 0; i < ids.length; i += 100) {
  const result = await xbl('player/stats', {
    xuids: [xuid],
    stats: ids.slice(i, i + 100).map((titleId) => ({ name: 'MinutesPlayed', titleId })),
  });
  for (const stat of result?.statlistscollection?.[0]?.stats ?? []) {
    if (stat.name === 'MinutesPlayed' && stat.value != null) minutes.set(String(stat.titleid), Number(stat.value));
  }
}

const games = [];
for (const t of titles) {
  const id = String(t.titleId);
  const playtimeMinutes = minutes.get(id) ?? 0;
  const lastPlayed = toIso(t.titleHistory?.lastTimePlayed); // "0001-01-01" means never.
  const image = t.displayImage?.replace(/^http:/, 'https:');
  games.push({
    platform: 'xbox',
    platformId: id,
    title: t.name,
    devices: t.devices ?? [],
    playtimeMinutes,
    lastPlayed,
    cover: playtimeMinutes > 0 || lastPlayed ? await downloadCover(`xbox-${id}`, [image]) : null,
  });
}

const noPlaytime = games.filter((g) => !g.playtimeMinutes && g.lastPlayed).length;
if (noPlaytime) console.log(`${noPlaytime} played games report no playtime to Xbox; they'll show a last-played date only.`);
writePlatform('xbox', games);
