// Syncs owned Steam games, playtime and last-played dates via the Steam Web API.
// Needs STEAM_API_KEY and STEAM_ID (64-bit id or custom profile URL name) in .env.local.
import { loadEnv, requireEnv, writePlatform, downloadCover, toIso } from './lib.mjs';

loadEnv();
const key = requireEnv('STEAM_API_KEY', 'Get one at https://steamcommunity.com/dev/apikey (any domain name works).');
const idOrName = requireEnv('STEAM_ID', 'Your 17-digit SteamID, or the name in steamcommunity.com/id/<name>.');

const api = async (endpoint, params) => {
  const url = new URL(`https://api.steampowered.com/${endpoint}`);
  for (const [k, v] of Object.entries({ key, format: 'json', ...params })) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Steam ${endpoint} failed: ${res.status} ${res.statusText}`);
  return res.json();
};

let steamId = idOrName;
if (!/^\d{17}$/.test(idOrName)) {
  const { response } = await api('ISteamUser/ResolveVanityURL/v1/', { vanityurl: idOrName });
  if (response.success !== 1) throw new Error(`Could not find a Steam profile named "${idOrName}".`);
  steamId = response.steamid;
}

const { response } = await api('IPlayerService/GetOwnedGames/v1/', {
  steamid: steamId,
  include_appinfo: 1,
  include_played_free_games: 1,
});
if (!response.games) {
  console.error('Steam returned no games. In Steam, set Profile > Edit Profile > Privacy Settings > Game details to Public, then sync again.');
  process.exit(1);
}

const coverUrls = (appid) => [
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/library_600x900.jpg`,
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`,
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
];

const games = response.games.map((g) => ({
  platform: 'steam',
  platformId: String(g.appid),
  title: g.name,
  playtimeMinutes: g.playtime_forever ?? 0,
  lastPlayed: g.rtime_last_played ? toIso(g.rtime_last_played * 1000) : null,
  cover: null,
}));

// Covers only for games actually played, a few at a time.
const played = games.filter((g) => g.playtimeMinutes > 0);
for (let i = 0; i < played.length; i += 8) {
  await Promise.all(
    played.slice(i, i + 8).map(async (g) => {
      g.cover = await downloadCover(`steam-${g.platformId}`, coverUrls(g.platformId));
    }),
  );
}
// Newer games keep art at hashed URLs; the store API knows their header image.
for (const g of played.filter((g) => !g.cover)) {
  try {
    const res = await fetch(`https://store.steampowered.com/api/appdetails?appids=${g.platformId}&filters=basic`);
    const info = (await res.json())?.[g.platformId]?.data;
    g.cover = await downloadCover(`steam-${g.platformId}`, [info?.header_image, info?.capsule_imagev5]);
  } catch {
    // Leave it without a cover; the page shows the title instead.
  }
}
const missing = played.filter((g) => !g.cover);
if (missing.length) console.log(`No cover found for: ${missing.map((g) => g.title).join(', ')}`);

writePlatform('steam', games);
