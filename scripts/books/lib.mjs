// Shared helpers for the book search (scripts/books).
// readLibrary() merges the newest Goodreads and StoryGraph exports into one list of read books;
// describe.mjs looks each one up on Open Library, and build.mjs writes the page's books.json.
//
// The exports stay out of this repo (they list every to-read book and more). They're read from
// BOOK_EXPORTS_DIR in .env.local, or ../book-rec-engine by default: the newest
// goodreads_library_export*.csv and storygraph_export*.csv there, by name.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadEnv, readJson } from '../games/lib.mjs';

export { ROOT, loadEnv, readJson, writeJson } from '../games/lib.mjs';
export const DATA_DIR = path.join(ROOT, 'src/data/books');
export const PAGE_DIR = path.join(ROOT, 'public/experiments/books');
export const DETAILS_FILE = path.join(DATA_DIR, 'details.json');

// overrides.json is keyed by a book's id (printed by the build and in books.json):
//   "nemesis-games": { "description": "...", "hidden": true, "olKey": "/works/OL17755458W" }
// overrides.private.json is never committed; its fields win, so hides there stay unnamed.
export function readOverrides() {
  const overrides = { ...readJson(path.join(DATA_DIR, 'overrides.json'), {}) };
  for (const [id, fields] of Object.entries(readJson(path.join(DATA_DIR, 'overrides.private.json'), {}))) {
    overrides[id] = { ...overrides[id], ...fields };
  }
  return overrides;
}

// Full CSV parser: Goodreads reviews can hold quoted commas and line breaks.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') cell += text[++i];
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function newest(dir, prefix) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.csv')).sort() : [];
  return files.length ? path.join(dir, files.at(-1)) : null;
}

export const slug = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Goodreads puts the series in the title: "Reign & Ruin (Mages of the Wheel, #1)",
// or with several numbers: "Working for Bigfoot (The Dresden Files, #2.5, 7.3, 11.2)".
const SERIES = /\s*\(([^()]+?),?\s*#([\d.]+(?:\s*[-,]\s*[\d.]+)*)\)\s*$/;
export function splitSeries(title) {
  const m = title.match(SERIES);
  return m ? { title: title.slice(0, m.index).trim(), series: m[1].trim(), seriesNumber: m[2] } : { title, series: null, seriesNumber: null };
}
// For matching the two exports: title and author surname, ignoring case, accents and punctuation.
// shortKey also drops the subtitle; it's only used when just one book has it (not "Frieren: ..., Vol. 13").
const surname = (author) => slug(author.split(',')[0]).split('-').at(-1);
const fullKey = (title, author) => `${slug(splitSeries(title).title)}|${surname(author)}`;
const shortKey = (title, author) => `${slug(splitSeries(title).title.split(':')[0])}|${surname(author)}`;
// Last resort, by title alone: the apps sometimes credit different first authors (Cixin Liu, Liu Cixin)
// and word titles differently ("Coldwire", "Cold Wire"; "Hard in Hightown", "Dragon Age: Hard in Hightown";
// "Hekate", "Hekate: The Witch"). Used only when just one Goodreads book has the key.
function titleKeys(title) {
  const base = splitSeries(title).title.replace(/\s*\([^()]*\)\s*$/, '');
  const parts = base.split(':').map((p) => p.trim()).filter(Boolean);
  const keys = [base, parts[0], parts.at(-1), [...parts].sort().join(' ')].map((t) => slug(t).replace(/-/g, ''));
  return [...new Set(keys)].filter((k) => k.length >= 4);
}
const isbn = (s) => (s || '').replace(/[^0-9X]/gi, '') || null;
// Exports write dates as 2026/03/31; the page wants 2026-03-31.
const day = (s) => (/^\d{4}\/\d{2}\/\d{2}$/.test(s) ? s.replace(/\//g, '-') : null);
const plain = (html) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim() || null;
const STATUS = { read: 'read', 'currently-reading': 'reading', 'did-not-finish': 'dnf' };
const BUILT_IN_SHELVES = new Set(['read', 'to-read', 'currently-reading', 'did-not-finish']);

// Each read as { start, end }; start is null when only the finish date is known.
function storygraphReads(dates) {
  return dates
    .split(',')
    .map((s) => s.trim().split('-'))
    .map(([a, b]) => (b ? { start: day(a), end: day(b) } : { start: null, end: day(a) }))
    .filter((r) => r.end);
}

// Folds one copy of a book into another: a StoryGraph entry, or a "sameAs" override.
// A fractional StoryGraph rating (3.75) is more exact than Goodreads' whole stars, so it wins.
function mergeInto(book, other) {
  book.reads = mergeReads([...book.reads, ...other.reads]);
  book.readCount = Math.max(book.readCount, other.readCount, book.reads.length);
  if (other.rating && !Number.isInteger(other.rating)) book.rating = other.rating;
  else book.rating ??= other.rating;
  book.review ??= other.review;
  if (other.status === 'read' && book.status !== 'read') book.status = 'read';
}

// The same read logged in both apps can be a few days apart; keep StoryGraph's, it has the start.
function mergeReads(reads) {
  const out = [];
  for (const r of reads.sort((a, b) => (b.start ? 1 : 0) - (a.start ? 1 : 0))) {
    const near = out.find((o) => Math.abs(new Date(o.end) - new Date(r.end)) <= 7 * 864e5);
    if (!near) out.push(r);
  }
  return out.sort((a, b) => b.end.localeCompare(a.end));
}

export function readLibrary() {
  loadEnv();
  const dir = path.resolve(ROOT, process.env.BOOK_EXPORTS_DIR || '../book-rec-engine');
  const grFile = newest(dir, 'goodreads_library_export');
  const sgFile = newest(dir, 'storygraph_export');
  if (!grFile && !sgFile) {
    console.error(`No goodreads_library_export*.csv or storygraph_export*.csv in ${dir}. Set BOOK_EXPORTS_DIR in .env.local.`);
    process.exit(1);
  }
  const books = new Map(); // fullKey -> book
  const byIsbn = new Map();
  const byShort = new Map(); // shortKey -> book, or null when several books share it
  const byTitle = new Map(); // titleKeys -> book, or null when several books share it

  for (const row of grFile ? parseCsv(fs.readFileSync(grFile, 'utf8')) : []) {
    const status = STATUS[row['Exclusive Shelf']];
    if (!status) continue;
    const { title, series, seriesNumber } = splitSeries(row.Title.replace(/\u200b/g, ''));
    const book = {
      goodreadsId: row['Book Id'],
      title,
      author: row.Author.replace(/\s+/g, ' '),
      series,
      seriesNumber,
      isbn13: isbn(row.ISBN13),
      isbn10: isbn(row.ISBN),
      status,
      rating: Number(row['My Rating']) || null,
      format: row.Binding || null,
      pages: Number(row['Number of Pages']) || null,
      published: Number(row['Original Publication Year'] || row['Year Published']) || null,
      reads: day(row['Date Read']) ? [{ start: null, end: day(row['Date Read']) }] : [],
      readCount: Number(row['Read Count']) || 0,
      shelves: row.Bookshelves.split(',').map((s) => s.trim()).filter((s) => s && !BUILT_IN_SHELVES.has(s)),
      review: plain(row['My Review']),
    };
    // Two editions of one book on the shelf become one entry.
    const key = fullKey(row.Title, row.Author);
    const twin = books.get(key);
    if (twin) {
      twin.reads = mergeReads([...twin.reads, ...book.reads]);
      twin.readCount = Math.max(twin.readCount, book.readCount, twin.reads.length);
      twin.rating ??= book.rating;
      twin.review ??= book.review;
      twin.shelves = [...new Set([...twin.shelves, ...book.shelves])];
      if (book.isbn13) byIsbn.set(book.isbn13, twin);
      continue;
    }
    books.set(key, book);
    if (book.isbn13) byIsbn.set(book.isbn13, book);
    const short = shortKey(row.Title, row.Author);
    byShort.set(short, byShort.has(short) ? null : book);
    for (const k of titleKeys(row.Title)) byTitle.set(k, byTitle.has(k) ? null : book);
  }

  // StoryGraph adds start dates, rereads, quarter-star ratings, and books the Goodreads export missed.
  for (const row of sgFile ? parseCsv(fs.readFileSync(sgFile, 'utf8')) : []) {
    const status = STATUS[row['Read Status']];
    if (!status) continue;
    const key = fullKey(row.Title, row.Authors);
    const sg = {
      reads: storygraphReads(row['Dates Read'] || row['Last Date Read'] || ''),
      rating: Number(row['Star Rating']) || null,
      readCount: Number(row['Read Count']) || 0,
      review: plain(row.Review || ''),
    };
    const book =
      byIsbn.get(isbn(row['ISBN/UID'])) ??
      books.get(key) ??
      byShort.get(shortKey(row.Title, row.Authors)) ??
      titleKeys(row.Title).map((k) => byTitle.get(k)).find(Boolean);
    if (book) {
      mergeInto(book, { ...sg, status });
      continue;
    }
    const { title, series, seriesNumber } = splitSeries(row.Title.replace(/\u200b/g, ''));
    books.set(key, {
      goodreadsId: null,
      title,
      author: row.Authors.split(',')[0].trim(),
      series,
      seriesNumber,
      isbn13: isbn(row['ISBN/UID'])?.length === 13 ? isbn(row['ISBN/UID']) : null,
      isbn10: null,
      status,
      format: row.Format || null,
      pages: null,
      published: null,
      shelves: [],
      ...sg,
      reads: mergeReads(sg.reads),
      readCount: Math.max(sg.readCount, sg.reads.length),
    });
  }

  // Ids are title slugs, with the author added when two books share a title. Titles with no
  // Latin letters (火星救援, Πατρίδα) use the ISBN instead.
  let list = [...books.values()];
  const base = (b) => (/[a-z]/.test(slug(b.title)) ? slug(b.title) : `isbn-${b.isbn13 ?? b.isbn10 ?? slug(b.author)}`);
  const taken = new Map();
  for (const b of list) taken.set(base(b), (taken.get(base(b)) ?? 0) + 1);
  for (const b of list) b.id = taken.get(base(b)) > 1 ? `${base(b)}-${slug(b.author)}` : base(b);

  // "sameAs": "<id>" in overrides.json folds a copy matching missed into that book,
  // e.g. a translation logged in StoryGraph: "isbn-9787229100605": { "sameAs": "the-martian" }.
  const overrides = readOverrides();
  for (const b of list) {
    const target = overrides[b.id]?.sameAs && list.find((o) => o.id === overrides[b.id].sameAs);
    if (overrides[b.id]?.sameAs && !target) console.warn(`overrides: "${b.id}" is sameAs "${overrides[b.id].sameAs}", which isn't a book`);
    if (target) mergeInto(target, b), (b.folded = true);
  }
  list = list.filter((b) => !b.folded);
  return { books: list, sources: [grFile, sgFile].filter(Boolean).map((f) => path.basename(f)) };
}
