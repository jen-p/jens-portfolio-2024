// Syncs PS4 and PS5 games with playtime from PlayStation Network, using the
// unofficial psn-api package (the same API the PlayStation app uses).
// PS3, Vita and older consoles don't report playtime, so they don't appear.
//
// PSN_NPSSO lasts about two months:
//   1. Sign in at https://www.playstation.com in your browser.
//   2. In the same browser, open https://ca.account.sony.com/api/v1/ssocookie
//   3. Copy the 64-character "npsso" value into PSN_NPSSO in .env.local.
import {
  exchangeNpssoForAccessCode,
  exchangeAccessCodeForAuthTokens,
  getUserPlayedGames,
} from 'psn-api';
import { loadEnv, requireEnv, writePlatform, downloadCover, toIso } from './lib.mjs';

loadEnv();
const npsso = requireEnv('PSN_NPSSO', 'See the steps at the top of scripts/games/sync-playstation.mjs.');

let auth;
try {
  auth = await exchangeAccessCodeForAuthTokens(await exchangeNpssoForAccessCode(npsso));
} catch {
  console.error('PlayStation rejected PSN_NPSSO. It has probably expired: get a fresh one (steps in sync-playstation.mjs).');
  process.exit(1);
}

const titles = [];
for (let offset = 0; ; ) {
  const page = await getUserPlayedGames(auth, 'me', { limit: 200, offset });
  titles.push(...page.titles);
  if (!page.nextOffset || page.nextOffset <= offset || titles.length >= page.totalItemCount) break;
  offset = page.nextOffset;
}

// "PT228H56M33S" -> minutes.
const minutes = (duration) => {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/.exec(duration ?? '');
  return m ? Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60) : 0;
};

// Portrait art fits the page's 2:3 cards best; square box art (MASTER) crops well too.
// Sony's image server resizes with ?w=, which cuts a 1 MB original to about 50 KB.
const COVER_TYPES = ['PORTRAIT_BANNER', 'MASTER'];
const coverUrls = (t) => {
  const images = t.concept?.media?.images ?? [];
  return [...COVER_TYPES.map((type) => images.find((i) => i.type === type)?.url), t.imageUrl]
    .filter(Boolean)
    .map((url) => `${url}?w=600`);
};

// PSN lists apps too (Netflix shows up as ps4_videoservice_web_app); keep games only.
const isGame = (t) => /^(ps4_game|ps5_native_game|pspc_game|unknown)$/.test(t.category);

const games = [];
for (const t of titles.filter(isGame)) {
  const playtimeMinutes = minutes(t.playDuration);
  games.push({
    platform: 'playstation',
    platformId: t.titleId,
    title: t.concept?.name || t.name,
    console: t.category === 'ps5_native_game' ? 'PS5' : t.category === 'ps4_game' ? 'PS4' : t.category,
    playtimeMinutes,
    lastPlayed: toIso(t.lastPlayedDateTime),
    cover: playtimeMinutes > 0 ? await downloadCover(`playstation-${t.titleId}`, coverUrls(t)) : null,
  });
}

writePlatform('playstation', games);
