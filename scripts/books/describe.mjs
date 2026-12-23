// Looks up what each read book is about on Open Library: its description, subjects and cover.
// Saves src/data/books/details.json and skips books already there, so it can be stopped and rerun.
// Run after a new export: npm run books:describe (it rebuilds when done).
//
// To steer a lookup, set "olKey" in overrides.json to the book's Open Library work, e.g.
//   "reign-and-ruin": { "olKey": "/works/OL45675622W" }
// Delete a book's entry in details.json to look it up again. --retry looks up every book
// that had no description last time.
//
// GOOGLE_BOOKS_API_KEY in .env.local (optional) fills in descriptions Open Library lacks:
// console.cloud.google.com > APIs & Services > enable Books API > Credentials > API key.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DETAILS_FILE, readJson, readLibrary, readOverrides, writeJson } from './lib.mjs';

const { books } = readLibrary();
const overrides = readOverrides();
const details = readJson(DETAILS_FILE, {});
const retry = process.argv.includes('--retry');
const googleKey = process.env.GOOGLE_BOOKS_API_KEY;

const todo = books.filter((b) => {
  const d = details[b.id];
  if (overrides[b.id]?.hidden) return false;
  if (overrides[b.id]?.olKey && d?.key !== overrides[b.id].olKey) return true;
  return !d || (retry && !d.description);
});
if (!todo.length) {
  console.log('Every book has been looked up.');
  process.exit(0);
}
console.log(`Looking up ${todo.length} books (about ${Math.ceil((todo.length * 2.5) / 3 / 60)} minutes)...`);

// Open Library allows 3 requests a second to clients that identify themselves.
const HEADERS = { 'User-Agent': 'jenniferpatel.com book search (https://jenniferpatel.com)' };
// Open Library is slow to answer, so several lookups run at once, sharing one request pace.
const WORKERS = 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextSlot = 0;
async function paced(ms) {
  const now = Date.now();
  nextSlot = Math.max(nextSlot, now) + ms;
  await wait(nextSlot - ms - now);
}
async function get(url, headers = HEADERS) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await paced(350 * 2 ** attempt);
    try {
      const res = await fetch(url, { headers });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) continue;
      if (!res.ok) throw new Error(`${url} failed: ${res.status} ${res.statusText}`);
      return await res.json();
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
  return null;
}

const SEARCH_FIELDS = 'key,title,author_name,subject,person,place,cover_i,first_publish_year';
async function searchOpenLibrary(book) {
  for (const isbn of [book.isbn13, book.isbn10].filter(Boolean)) {
    const hit = (await get(`https://openlibrary.org/search.json?q=isbn:${isbn}&fields=${SEARCH_FIELDS}&limit=1`))?.docs?.[0];
    if (hit) return hit;
  }
  const title = encodeURIComponent(book.title.split(':')[0]);
  const author = encodeURIComponent(book.author);
  return (await get(`https://openlibrary.org/search.json?title=${title}&author=${author}&fields=${SEARCH_FIELDS}&limit=1`))?.docs?.[0] ?? null;
}

// Descriptions often end with source links or "Also contained in" lists; keep just the prose.
const cleanDescription = (text) =>
  (typeof text === 'string' ? text : text?.value ?? '')
    .split(/\n-{3,}|\n\*{3,}|\(\[source\]|\[source\]/i)[0]
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || null;

// Subjects mix useful words ("Space warfare", "Jim Holden (Fictitious character)") with
// catalog noise ("Fiction, science fiction, general", "nyt:...", "series:...").
const NOISE = /^(fiction|nyt:|series:|award:|reading level|accessible book|protected daisy|in library|large type|open library|general|english|literature|novel|ficción|roman|new york times|lending library|overdrive|long now)/i;
const cleanSubjects = (list = []) => {
  const seen = new Set();
  return list
    .map((s) => s.replace(/\s*\(fictitious character\)/i, '').replace(/,\s*fiction$/i, '').trim())
    .filter((s) => s.length > 2 && s.length < 50 && !NOISE.test(s) && !/fiction,|series:|^\[/i.test(s))
    .filter((s) => !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
    .slice(0, 20);
};

async function googleDescription(book) {
  if (!googleKey) return null;
  const q = book.isbn13 ? `isbn:${book.isbn13}` : `intitle:${book.title} inauthor:${book.author}`;
  const data = await get(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=1&key=${googleKey}`, {});
  return cleanDescription(data?.items?.[0]?.volumeInfo?.description);
}

let found = 0;
let done = 0;
const queue = [...todo];
async function worker() {
  for (let book = queue.shift(); book; book = queue.shift()) {
    // A failed lookup isn't saved, so the next run tries that book again.
    await lookUp(book).catch((err) => console.warn(`  Skipped ${book.id}: ${err.message}`));
  }
}
async function lookUp(book) {
  const olKey = overrides[book.id]?.olKey;
  const hit = olKey ? { key: olKey, ...(await get(`https://openlibrary.org/search.json?q=key:${olKey}&fields=${SEARCH_FIELDS}&limit=1`))?.docs?.[0] } : await searchOpenLibrary(book);
  const work = hit?.key ? await get(`https://openlibrary.org${hit.key}.json`) : null;
  const description = cleanDescription(work?.description) ?? (await googleDescription(book));
  details[book.id] = {
    title: book.title, // So details.json is readable by hand.
    key: hit?.key ?? null,
    description,
    subjects: cleanSubjects([...(hit?.subject ?? []), ...(work?.subjects ?? [])]),
    people: (hit?.person ?? []).slice(0, 10),
    places: (hit?.place ?? []).slice(0, 10),
    cover: hit?.cover_i ?? work?.covers?.find((c) => c > 0) ?? null,
    firstPublished: hit?.first_publish_year ?? null,
  };
  if (description) found++;
  if (++done % 25 === 0 || done === todo.length) {
    writeJson(DETAILS_FILE, details);
    console.log(`  ${done}/${todo.length} (${found} with descriptions)`);
  }
}
await Promise.all(Array.from({ length: WORKERS }, worker));
writeJson(DETAILS_FILE, details);

const missing = todo.filter((b) => !details[b.id]?.description);
console.log(`Found ${found} of ${todo.length} descriptions.`);
if (missing.length) {
  console.log(`No description for ${missing.length}; they're still searchable by title, author, series and subjects. Some:`);
  for (const b of missing.slice(0, 15)) console.log(`  ${b.id}  (${b.title} / ${b.author})`);
}
spawnSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'build.mjs')], { stdio: 'inherit' });
