// Syncs Epic Games Store games and playtime through the services the Epic launcher uses.
// Unofficial: Epic documents no public API for this, so it can break without notice.
// Endpoints and the launcher's client ID follow Legendary (github.com/derrod/legendary, GPL-3.0),
// which Heroic also uses.
//
// First time, or when the saved login has expired:
//   1. Sign in at https://www.epicgames.com in your browser.
//   2. Open this URL in the same browser:
//      https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code
//   3. Copy the "authorizationCode" value and run, within about 5 minutes:
//      npm run games:epic -- <authorizationCode>
// The script saves a refresh token to .env.epic.local (gitignored) and uses it on later syncs.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, writePlatform, downloadCover } from './lib.mjs';

const SESSION_FILE = path.join(ROOT, '.env.epic.local');
const OAUTH = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const LIBRARY = 'https://library-service.live.use1a.on.epicgames.com/library/api/public';
const CATALOG = 'https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace';
// The Epic launcher's own public client credentials, as used by Legendary and Heroic.
const CLIENT = Buffer.from('34a02cf8f4414e29b15921876da36f9a:daafbccc737745039dffe53d94fc76cf').toString('base64');
const HELP = 'Get a new authorization code: see the steps at the top of scripts/games/sync-epic.mjs.';

async function login(params) {
  const res = await fetch(OAUTH, {
    method: 'POST',
    headers: { Authorization: `Basic ${CLIENT}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, token_type: 'eg1' }),
  });
  if (!res.ok) return null;
  return res.json();
}

const code = process.argv[2]?.trim();
const saved = fs.existsSync(SESSION_FILE)
  ? fs.readFileSync(SESSION_FILE, 'utf8').match(/^EPIC_REFRESH_TOKEN=(.+)$/m)?.[1]
  : null;

let session = null;
if (code) session = await login({ grant_type: 'authorization_code', code });
else if (saved) session = await login({ grant_type: 'refresh_token', refresh_token: saved });
if (!session) {
  console.error(code ? 'Epic rejected the code. Codes work once and expire after about 5 minutes.' : 'No working Epic login.');
  console.error(HELP);
  process.exit(1);
}
fs.writeFileSync(
  SESSION_FILE,
  `# Epic refresh token for scripts/games/sync-epic.mjs. Never commit this file.\n` +
    `# Expires ${session.refresh_expires_at}.\nEPIC_REFRESH_TOKEN=${session.refresh_token}\n`,
);

async function get(url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${session.access_token}` } });
  if (!res.ok) throw new Error(`Epic request failed: ${res.status} ${res.statusText} for ${url.split('?')[0]}`);
  return res.json();
}

// Owned items, paged. Unreal Engine marketplace assets live in the "ue" namespace.
const records = [];
let cursor = '';
do {
  const page = await get(`${LIBRARY}/items?includeMetadata=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
  records.push(...page.records.filter((r) => r.namespace !== 'ue' && r.catalogItemId));
  cursor = page.responseMetadata?.nextCursor;
} while (cursor);

// Playtime in seconds, keyed by app name. Epic keeps no last-played date here.
const playtime = new Map();
for (const p of await get(`${LIBRARY}/playtime/account/${session.account_id}/all`)) {
  playtime.set(p.artifactId, (playtime.get(p.artifactId) ?? 0) + p.totalTime);
}

const games = [];
const seen = new Set();
for (const r of records) {
  if (seen.has(r.catalogItemId)) continue;
  seen.add(r.catalogItemId);
  const items = await get(
    `${CATALOG}/${r.namespace}/bulk/items?id=${r.catalogItemId}&includeDLCDetails=true&includeMainGameDetails=true&country=US&locale=en`,
  );
  const item = items[r.catalogItemId];
  if (!item) continue;
  const categories = (item.categories ?? []).map((c) => c.path);
  // Keep games only: DLC points at its main game, and add-ons, extras and apps are skipped.
  if (item.mainGameItem || !categories.includes('games') || categories.includes('addons')) continue;

  const playtimeMinutes = Math.round((playtime.get(r.appName) ?? 0) / 60);
  const image = (type) => item.keyImages?.find((k) => k.type === type)?.url;
  games.push({
    platform: 'epic',
    platformId: r.appName || r.catalogItemId,
    title: item.title,
    playtimeMinutes,
    lastPlayed: null,
    cover: playtimeMinutes > 0
      ? await downloadCover(`epic-${r.catalogItemId}`, [image('DieselGameBoxTall'), image('OfferImageTall'), image('DieselGameBox')])
      : null,
  });
}

writePlatform('epic', games);
