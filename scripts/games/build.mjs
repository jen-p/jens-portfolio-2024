// Merges every src/data/games/<platform>.json with overrides.json into
// public/experiments/games/games.json, the only file the page reads.
//
// Copies of one game (on several stores, or several editions) become one entry,
// matched by title with edition suffixes removed, or by the store ids GOG lists.
// overrides.json is keyed by the entry's id (printed below and in games.json):
//   "the-witcher-3-wild-hunt": { "rating": 5, "notes": "..." }
// Any field can be set: title, rating, notes, hidden, unlisted, alsoOn, played, playtimeMinutes,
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
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // é -> e, so Pokémon and Pokemon match.
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(EDITION, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Store keys as Galaxy writes them, e.g. steam_292030, so GOG's otherReleases can match.
const STORE_KEY = { steam: 'steam', gog: 'gog', ea: 'origin', xbox: 'xboxone', playstation: 'psn' };

// Hand-kept lists for platforms with no API: src/data/games/manual/<platform>.csv,
// with columns title,hours,last_played,console,released. Only title is required; last_played
// and released can be 2024, 2024-03 or 2024-03-15. released is the game's release date on that
// console: with no last_played, the page sorts the game by it and labels it as a release date. These are committed, unlike the synced files.
const MANUAL_DIR = path.join(DATA_DIR, 'manual');

// manual/classic.csv holds games from before playtime was tracked (SNES, PS1, DS...):
// title,console,amount,years,notes, where amount is "a lot", "some" or "a little".
// They get their own section on the page and don't count toward hours.
const CLASSIC_FILE = 'classic.csv';
const AMOUNTS = ['a lot', 'some', 'a little'];
function parseCsvLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') cell += line[++i];
    else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) cells.push(cell.trim()), (cell = '');
    else cell += ch;
  }
  return [...cells, cell.trim()];
}
function readCsv(file) {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  const columns = parseCsvLine(header);
  return lines.map((line) => Object.fromEntries(parseCsvLine(line).map((v, i) => [columns[i], v])));
}
// <platform>.private.csv works the same but is never committed, for games the repo shouldn't name.
function readManual(file) {
  const platform = path.basename(file, '.csv').replace(/\.private$/, '');
  return readCsv(file).map((row) => {
    const date = row.last_played ? new Date(row.last_played) : null;
    const released = row.released ? new Date(row.released) : null;
    return {
      platform,
      platformId: `${row.console || platform}-${slug(row.title)}`,
      title: row.title,
      playtimeMinutes: Math.round(Number(row.hours || 0) * 60),
      lastPlayed: date && !isNaN(date) ? date.toISOString() : null,
      released: released && !isNaN(released) ? released.toISOString() : null,
      played: true, // Being on a hand-kept list means it was played, even with no hours.
      cover: null,
    };
  });
}

const copies = [
  ...fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.json') && !f.startsWith('overrides') && f !== 'series.json')
    .flatMap((f) => readJson(path.join(DATA_DIR, f)).games),
  ...(fs.existsSync(MANUAL_DIR) ? fs.readdirSync(MANUAL_DIR) : [])
    .filter((f) => f.endsWith('.csv') && f !== CLASSIC_FILE)
    .flatMap((f) => readManual(path.join(MANUAL_DIR, f))),
];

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
const unlisted = [];
for (const [id, group] of entries) {
  group.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
  const merged = {
    id,
    title: group[0].title,
    playtimeMinutes: group.reduce((sum, c) => sum + c.playtimeMinutes, 0),
    lastPlayed: latest(group.map((c) => c.lastPlayed)),
    released: latest(group.map((c) => c.released)),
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
  if (merged.lastPlayed || !merged.released) delete merged.released; // Only a stand-in for a missing date.
  const played = merged.played ?? (merged.playtimeMinutes > 0 || merged.lastPlayed !== null || group.some((c) => c.played));
  delete merged.played;
  if (merged.hidden) continue;
  if (!played) {
    unplayed++;
    continue;
  }
  delete merged.hidden;
  // "unlisted": true keeps a game off the page but still counts its hours toward its series.
  if (merged.unlisted) unlisted.push(merged);
  else games.push(merged);
}

games.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes || a.title.localeCompare(b.title));

const classicFile = path.join(MANUAL_DIR, CLASSIC_FILE);
const classics = [];
for (const row of fs.existsSync(classicFile) ? readCsv(classicFile) : []) {
  const id = `classic-${slug(row.title)}`;
  if (classics.some((c) => c.id === id)) {
    console.warn(`classic.csv: "${row.title}" is listed twice; give each a distinct title (e.g. add a subtitle).`);
    continue;
  }
  const amount = (row.amount || 'some').toLowerCase();
  if (!AMOUNTS.includes(amount)) console.warn(`classic.csv: "${row.title}" has amount "${row.amount}"; use ${AMOUNTS.join(', ')}`);
  const classic = {
    id,
    title: row.title,
    console: row.console || null,
    amount: AMOUNTS.includes(amount) ? amount : 'some',
    years: row.years || null,
    cover: null,
    rating: null,
    notes: row.notes || null,
    ...overrides[id],
  };
  if (overrides[id]) entries.set(id, []); // So the unknown-id warning below skips it.
  if (classic.hidden) continue;
  delete classic.hidden;
  classics.push(classic);
}
classics.sort((a, b) => AMOUNTS.indexOf(a.amount) - AMOUNTS.indexOf(b.amount) || a.title.localeCompare(b.title));
// Box art found by covers.mjs (covers/art-<id>.*) fills in where no platform gave a cover.
const artFiles = fs.existsSync(COVERS_DIR) ? fs.readdirSync(COVERS_DIR).filter((f) => f.startsWith('art-')) : [];
for (const g of [...games, ...classics]) {
  const art = artFiles.find((f) => f.startsWith(`art-${g.id}.`));
  if (!g.cover && art) g.cover = `covers/${art}`;
  delete g.coverSearch;
  delete g.coverId;
}

// Series: src/data/games/series.json maps a series name to words that must appear in a title,
// as whole words ("myst" doesn't match "mystery"). A game's override can name its series
// ("series": "Persona") or opt out ("series": false). Only series with 2+ games are kept.
const seriesWords = readJson(path.join(DATA_DIR, 'series.json'), {});
const foldTitle = (t) => ` ${t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const seriesOf = (item) => {
  const set = overrides[item.id]?.series;
  if (set !== undefined) return set || null;
  const title = foldTitle(item.title);
  return Object.keys(seriesWords).find((name) => seriesWords[name].some((w) => title.includes(foldTitle(w)))) ?? null;
};
const series = Object.keys(seriesWords)
  .map((name) => {
    const inSeries = games.filter((g) => seriesOf(g) === name);
    const unlistedIn = unlisted.filter((g) => seriesOf(g) === name);
    const classicsIn = classics.filter((c) => seriesOf(c) === name);
    return {
      name,
      playtimeMinutes: [...inSeries, ...unlistedIn].reduce((sum, g) => sum + g.playtimeMinutes, 0),
      games: inSeries.map(({ id, title, playtimeMinutes }) => ({ id, title, playtimeMinutes })),
      classics: classicsIn.map(({ id, title }) => ({ id, title })),
    };
  })
  .filter((s) => s.games.length + s.classics.length >= 2)
  .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes || b.classics.length - a.classics.length);
for (const s of series) s.games.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
for (const g of [...games, ...classics]) delete g.series;

for (const id of Object.keys(overrides)) {
  if (!entries.has(id) && !foldedIds.has(id)) console.warn(`overrides.json: no game with id "${id}"`);
}

const out = path.join(PAGE_DIR, 'games.json');
writeJson(out, { builtAt: new Date().toISOString(), games, classics, series });

// Covers ship with the site, so drop any not on the page (hidden or no longer played).
// A later sync downloads them again if they're needed.
const used = new Set([...games, ...classics].map((g) => g.cover).filter(Boolean));
for (const file of fs.existsSync(COVERS_DIR) ? fs.readdirSync(COVERS_DIR) : []) {
  if (!used.has(`covers/${file}`)) fs.rmSync(path.join(COVERS_DIR, file));
}

const hours = Math.round(games.reduce((s, g) => s + g.playtimeMinutes, 0) / 60);
console.log(`Wrote ${games.length} played games (${hours} hours) to ${path.relative(ROOT, out)}; left out ${unplayed} owned but unplayed.`);
if (classics.length) console.log(`Plus ${classics.length} classic games from before playtime was tracked.`);
for (const g of games.slice(0, 15)) {
  console.log(`  ${String(Math.round(g.playtimeMinutes / 60)).padStart(5)}h  ${g.id}  [${g.platforms.join(', ')}]`);
}
