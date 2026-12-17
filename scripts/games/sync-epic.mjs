// Syncs Epic Games Store games and playtime through the services the Epic Games
// Launcher itself uses. Unofficial: Epic documents no public API, so this can break
// without notice. Endpoints and the launcher's public client id follow Legendary
// (github.com/derrod/legendary) and Heroic, which use the same ones.
//
// EPIC_CODE works once and expires after a few minutes, so get a fresh one right
// before each sync:
//   1. Sign in at https://www.epicgames.com in your browser.
//   2. Open this URL in the same browser:
//      https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code
//   3. Copy the "authorizationCode" value from the page into EPIC_CODE in .env.local.
// Epic only reports total playtime, not when a game was last played.
import { loadEnv, requireEnv, writePlatform, downloadCover } from './lib.mjs';

loadEnv();
const code = requireEnv('EPIC_CODE', 'See the steps at the top of scripts/games/sync-epic.mjs.');

// The Epic Games Launcher's own client: public, built into every copy of the launcher.
// Node's default User-Agent ("node") gets a bare 403 from Epic, so name this script instead.
const UA = { 'User-Agent': 'games-library-sync/1.0' };
const LAUNCHER = Buffer.from('34a02cf8f4414e29b15921876da36f9a:daafbccc737745039dffe53d94fc76cf').toString('base64');
const tokenRes = await fetch('https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token', {
  method: 'POST',
  headers: { ...UA, Authorization: `Basic ${LAUNCHER}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code, token_type: 'eg1' }),
});
if (!tokenRes.ok) {
  const err = await tokenRes.json().catch(() => ({}));
  console.error(`Epic rejected the code (${tokenRes.status}${err.errorCode ? `, ${err.errorCode}` : ''}): ${err.errorMessage ?? tokenRes.statusText}`);
  console.error('Codes work once and expire within minutes: get a fresh EPIC_CODE (steps in sync-epic.mjs).');
  process.exit(1);
}
const { access_token: token, account_id: accountId } = await tokenRes.json();
const auth = { ...UA, Authorization: `Bearer ${token}` };

async function get(url) {
  const res = await fetch(url, { headers: auth });
  if (!res.ok) throw new Error(`Epic request failed: ${res.status} ${res.statusText} (${new URL(url).pathname})`);
  return res.json();
}

// Everything on the account, a page at a time.
const LIBRARY = 'https://library-service.live.use1a.on.epicgames.com/library/api/public';
const records = [];
let cursor;
do {
  const page = await get(`${LIBRARY}/items?includeMetadata=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
  records.push(...page.records);
  cursor = page.responseMetadata?.nextCursor;
} while (cursor);

// Total seconds per appName ("artifactId"), across every PC the launcher ran on.
const seconds = new Map();
for (const p of await get(`${LIBRARY}/playtime/account/${accountId}/all`)) {
  seconds.set(p.artifactId, (seconds.get(p.artifactId) ?? 0) + (p.totalTime ?? 0));
}

// Titles and art come from the catalog, which takes up to 50 ids per namespace at once.
const byNamespace = new Map();
for (const r of records) {
  // Unreal Engine marketplace assets live in the "ue" namespace and are not games.
  if (!r.appName || !r.catalogItemId || r.namespace === 'ue') continue;
  if (!byNamespace.has(r.namespace)) byNamespace.set(r.namespace, []);
  byNamespace.get(r.namespace).push(r);
}
const catalog = new Map();
for (const [namespace, items] of byNamespace) {
  for (let i = 0; i < items.length; i += 50) {
    const ids = items.slice(i, i + 50).map((r) => r.catalogItemId).join(',');
    const data = await get(`https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace/${namespace}/bulk/items?id=${ids}&includeDLCDetails=true&includeMainGameDetails=true&country=US&locale=en`);
    for (const [id, item] of Object.entries(data)) catalog.set(id, item);
  }
}

const games = [];
const seen = new Set();
for (const r of [...byNamespace.values()].flat()) {
  const item = catalog.get(r.catalogItemId);
  // DLC and add-ons point at a main game; only keep the games themselves.
  if (!item || item.mainGameItem || item.categories?.some((c) => c.path === 'addons' || c.path?.startsWith('addons/'))) continue;
  if (seen.has(r.appName)) continue;
  seen.add(r.appName);
  const playtimeMinutes = Math.round((seconds.get(r.appName) ?? 0) / 60);
  const art = (type) => item.keyImages?.find((k) => k.type === type)?.url;
  games.push({
    platform: 'epic',
    platformId: r.appName,
    title: item.title,
    playtimeMinutes,
    lastPlayed: null,
    cover: playtimeMinutes > 0 ? await downloadCover(`epic-${r.appName}`, [art('DieselGameBoxTall'), art('OfferImageTall'), art('DieselGameBox')]) : null,
  });
}

writePlatform('epic', games);
