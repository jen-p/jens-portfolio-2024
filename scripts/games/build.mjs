// Merges every src/data/games/<platform>.json with overrides.json into
// public/experiments/games/games.json, the only file the page reads.
//
// Copies of one game (on several stores, or several editions) become one entry,
// matched by title with edition suffixes removed, or by the store ids GOG lists.
// overrides.json is keyed by the entry's id (printed below and in games.json):
//   "the-witcher-3-wild-hunt": { "rating": 5, "notes": "..." }
// Any field can be set: title, rating, notes, hidden, played, playtimeMinutes,
// lastPlayed, cover. Use "sameAs": "<other id>" to merge entries the titles miss.
import fs from 'node:fs';
import path from 'node:path';
import { COVERS_DIR, DATA_DIR, PAGE_DIR, ROOT, readJson, writeJson } from './lib.mjs';

// overrides.private.json is never committed: put hides there so the repo doesn't name them.
// Its fields win over overrides.json's.
const shared = readJson(path.join(DATA_DIR, 'overrides.json'), {});
const secret = readJson(path.join(DATA_DIR, 'overrides.private.json'), {});
const overrides = { ...shared };
for (const [id, fields] of Object.entries(secret)) overrides[id] = { ...overrides[id], ...fields };

const EDITION = /\s*[-–:]?\s*\(?(complete|enhanced|definitive|game of the year|goty|deluxe|digital deluxe|ultimate|gold|standard|director'?s cut)( edition)?\)?\s*$/i;
const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(EDITION, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Store keys as Galaxy writes them, e.g. steam_292030, so GOG's otherReleases can match.
const STORE_KEY = { steam: 'steam', gog: 'gog', ea: 'origin', xbox: 'xboxone', playstation: 'psn' };

const copies = fs
  .readdirSync(DATA_DIR)
  .filter((f) => f.endsWith('.json') && !f.startsWith('overrides'))
  .flatMap((f) => readJson(path.join(DATA_DIR, f)).games);

// Group copies: first by store id cross-references, then by title slug.
const idByStoreKey = new Map();
const foldedIds = new Set(); // Ids folded into another entry by "sameAs".
const entries = new Map();
for (const copy of copies) {
  const storeKey = `${STORE_KEY[copy.platform] ?? copy.platform}_${copy.platformId}`;
  let id =
    idByStoreKey.get(storeKey) ??
    (copy.otherReleases ?? []).map((k) => idByStoreKey.get(k)).find(Boolean) ??
    slug(copy.title);
  while (overrides[id]?.sameAs) {
    foldedIds.add(id);
    id = overrides[id].sameAs;
  }
  if (!entries.has(id)) entries.set(id, []);
  entries.get(id).push(copy);
  idByStoreKey.set(storeKey, id);
  for (const k of copy.otherReleases ?? []) if (!idByStoreKey.has(k)) idByStoreKey.set(k, id);
}

const latest = (dates) => dates.filter(Boolean).sort().at(-1) ?? null;
const games = [];
let unplayed = 0;
for (const [id, group] of entries) {
  group.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
  const merged = {
    id,
    title: group[0].title,
    playtimeMinutes: group.reduce((sum, c) => sum + c.playtimeMinutes, 0),
    lastPlayed: latest(group.map((c) => c.lastPlayed)),
    cover: group.find((c) => c.cover)?.cover ?? null,
    rating: null,
    notes: null,
    platforms: [...new Set(group.map((c) => c.platform))],
    copies: group.map(({ platform, platformId, title, playtimeMinutes, lastPlayed }) => ({
      platform, platformId, title, playtimeMinutes, lastPlayed,
    })),
    ...overrides[id],
  };
  delete merged.sameAs;
  const played = merged.played ?? (merged.playtimeMinutes > 0 || merged.lastPlayed !== null);
  delete merged.played;
  if (merged.hidden) continue;
  if (!played) {
    unplayed++;
    continue;
  }
  delete merged.hidden;
  games.push(merged);
}

for (const id of Object.keys(overrides)) {
  if (!entries.has(id) && !foldedIds.has(id)) console.warn(`overrides.json: no game with id "${id}"`);
}

games.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes || a.title.localeCompare(b.title));
const out = path.join(PAGE_DIR, 'games.json');
writeJson(out, { builtAt: new Date().toISOString(), games });

// Covers ship with the site, so drop any not on the page (hidden or no longer played).
// A later sync downloads them again if they're needed.
const used = new Set(games.map((g) => g.cover).filter(Boolean));
for (const file of fs.existsSync(COVERS_DIR) ? fs.readdirSync(COVERS_DIR) : []) {
  if (!used.has(`covers/${file}`)) fs.rmSync(path.join(COVERS_DIR, file));
}

const hours = Math.round(games.reduce((s, g) => s + g.playtimeMinutes, 0) / 60);
console.log(`Wrote ${games.length} played games (${hours} hours) to ${path.relative(ROOT, out)}; left out ${unplayed} owned but unplayed.`);
for (const g of games.slice(0, 15)) {
  console.log(`  ${String(Math.round(g.playtimeMinutes / 60)).padStart(5)}h  ${g.id}  [${g.platforms.join(', ')}]`);
}
