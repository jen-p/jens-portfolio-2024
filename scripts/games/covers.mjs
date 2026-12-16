// Finds cover art on SteamGridDB for games no platform gave a cover (Switch, EA, classics...).
// Saves covers/art-<id>.<ext>; build.mjs picks those up, and this skips games that have one.
// Run after a build: npm run games:covers (it rebuilds when done).
//
// STEAMGRIDDB_API_KEY: sign in at https://www.steamgriddb.com with Steam,
// then Preferences > API > generate a key, and put it in .env.local.
//
// To steer a lookup, set "coverSearch" in overrides.json, e.g.
//   "classic-monster-hunter-3ds": { "coverSearch": "Monster Hunter 4 Ultimate" }
// or "coverSearch": false to stop looking for one. When two games share a name
// (Link's Awakening 1993 and 2019), give SteamGridDB's game id instead:
//   "the-legend-of-zelda-link-s-awakening": { "coverId": 5253316 }
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR, PAGE_DIR, loadEnv, requireEnv, readJson, downloadCover } from './lib.mjs';

loadEnv();
const key = requireEnv('STEAMGRIDDB_API_KEY', 'See the steps at the top of scripts/games/covers.mjs.');

const overrides = {
  ...readJson(path.join(DATA_DIR, 'overrides.json'), {}),
  ...readJson(path.join(DATA_DIR, 'overrides.private.json'), {}),
};
const { games = [], classics = [] } = readJson(path.join(PAGE_DIR, 'games.json'), {});
// A cover counts only if its file is on disk: deleting a wrong art-<id> file
// should trigger a new lookup even before the next build.
const hasCover = (g) => g.cover && fs.existsSync(path.join(PAGE_DIR, g.cover));
const missing = [...games, ...classics].filter((g) => !hasCover(g) && overrides[g.id]?.coverSearch !== false);
if (!missing.length) {
  console.log('Every game has a cover.');
  process.exit(0);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function sgdb(endpoint) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait(300 * 2 ** attempt); // Gentle pacing; longer after a refusal.
    const res = await fetch(`https://www.steamgriddb.com/api/v2/${endpoint}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (res.status === 401 || res.status === 403) {
      console.error('SteamGridDB rejected STEAMGRIDDB_API_KEY. Check it under Preferences > API.');
      process.exit(1);
    }
    if (res.status === 429) continue;
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`SteamGridDB ${endpoint} failed: ${res.status} ${res.statusText}`);
    return (await res.json()).data;
  }
  throw new Error('SteamGridDB kept refusing requests; try again in a few minutes.');
}

const normalize = (t) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

// Match the game by SteamGridDB id if given, else by name: an exact title, then the top result.
async function findArt(query, coverId) {
  let match;
  if (coverId) {
    const game = await sgdb(`games/id/${coverId}`);
    match = game && { id: game.id, name: game.name };
  } else {
    const results = (await sgdb(`search/autocomplete/${encodeURIComponent(query)}`)) ?? [];
    match = results.find((r) => normalize(r.name) === normalize(query)) ?? results[0];
  }
  if (!match) return null;
  // 600x900 portrait grids match the page's cards. Highest-voted first; no NSFW or joke art.
  const grids = (await sgdb(`grids/game/${match.id}?dimensions=600x900&types=static&nsfw=false&humor=false`)) ?? [];
  const best = grids.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  return best ? { name: match.name, urls: [best.thumb, best.url] } : { name: match.name, urls: [] };
}

const found = [];
const notFound = [];
for (const g of missing) {
  const query = (overrides[g.id]?.coverSearch || g.title)
    .replace(/[™®]/g, '')
    .replace(/\s*\((3DS|DS|PSP|PS\d|PS Vita|\d{4})\)\s*/gi, ' ')
    .trim();
  const art = await findArt(query, overrides[g.id]?.coverId);
  const cover = art?.urls.length && (await downloadCover(`art-${g.id}`, art.urls));
  if (cover) found.push(`${g.title}  ←  ${art.name}`);
  else notFound.push(art ? `${g.title} (matched "${art.name}", but it has no portrait art)` : g.title);
}

console.log(`Found ${found.length} of ${missing.length}. Check each matches the right game:`);
for (const line of found) console.log(`  ${line}`);
if (notFound.length) console.log(`No art found for:\n  ${notFound.join('\n  ')}`);
console.log('A wrong match? Delete its covers/art-<id> file and set "coverSearch" in overrides.json.');

spawnSync(process.execPath, ['scripts/games/build.mjs'], { stdio: 'inherit' });
