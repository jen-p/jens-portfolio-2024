// Syncs EA app games and playtime through the GraphQL service the EA website itself uses.
// Unofficial: EA documents no public API, so this can break without notice.
// Query shapes follow github.com/1959771708/ea-library-export (CC-BY-4.0).
//
// EA_TOKEN expires after a few hours, so get a fresh one before each sync:
//   1. Sign in at https://www.ea.com in your browser.
//   2. Open this URL in the same browser:
//      https://accounts.ea.com/connect/auth?client_id=DX_DROP_JS_WEB_APP&response_type=token&prompt=none&redirect_uri=https%3A%2F%2Fwww.ea.com%2Fstatic-pages%2Fauth.html
//   3. Copy the access_token=... value from the address bar into EA_TOKEN in .env.local.
import { loadEnv, requireEnv, writePlatform, toIso } from './lib.mjs';

loadEnv();
const token = requireEnv('EA_TOKEN', 'See the steps at the top of scripts/games/sync-ea.mjs.');

async function gql(query) {
  const url = 'https://service-aggregation-layer.juno.ea.com/graphql?query=' + encodeURIComponent(query);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, 'x-client-id': 'EAX-JUNO-CLIENT', Accept: 'application/json' },
  });
  if (res.status === 401 || res.status === 403) {
    console.error('EA rejected the token. It has probably expired: get a fresh EA_TOKEN (steps in sync-ea.mjs).');
    process.exit(1);
  }
  if (!res.ok) throw new Error(`EA request failed: ${res.status} ${res.statusText}`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(`EA GraphQL error: ${body.errors.map((e) => e.message).join('; ')}`);
  return body.data;
}

// Only EA's own storefront: EA games bought on Steam already come from the Steam sync.
const owned = await gql(`query { me { ownedGameProducts(storefronts: [EA], locale: "DEFAULT",
  paging: {limit: 9999, next: null}, orderBy: {field: NAME, direction: ASC}) {
  items { id: originOfferId product { id name gameSlug trialDetails { trialType }
    baseItem(availabilities: [VISIBLE]) { title gameType } } } } } }`);

const NOT_A_GAME = /dlc|expansion|addon|add_on|extra|bundle|soundtrack/i;
const products = new Map(); // One entry per gameSlug: several offers can be one game.
for (const { id, product } of owned.me.ownedGameProducts.items) {
  if (!product?.gameSlug || product.trialDetails?.trialType) continue;
  if (NOT_A_GAME.test(product.baseItem?.gameType ?? '')) continue;
  if (!products.has(product.gameSlug)) {
    products.set(product.gameSlug, { offerId: id, title: product.baseItem?.title || product.name });
  }
}

const slugs = [...products.keys()];
const playtime = new Map();
for (let i = 0; i < slugs.length; i += 25) {
  const data = await gql(`query { me { recentGames(gameSlugs: ${JSON.stringify(slugs.slice(i, i + 25))}) {
    items { gameSlug totalPlayTimeSeconds lastSessionEndDate } } } }`);
  for (const item of data.me.recentGames.items) playtime.set(item.gameSlug, item);
}

const games = slugs.map((slug) => {
  const p = playtime.get(slug);
  const last = p?.lastSessionEndDate ? new Date(p.lastSessionEndDate) : null;
  return {
    platform: 'ea',
    platformId: products.get(slug).offerId,
    slug,
    title: products.get(slug).title,
    playtimeMinutes: Math.round((p?.totalPlayTimeSeconds ?? 0) / 60),
    lastPlayed: last && last.getTime() > 86_400_000 ? toIso(last) : null, // EA sends 1970 for "never".
    cover: null,
  };
});

writePlatform('ea', games);
