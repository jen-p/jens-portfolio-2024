// Merges the newest Goodreads and StoryGraph exports with details.json (from describe.mjs)
// and overrides.json into public/experiments/books/books.json, the only file the page reads.
//
// overrides.json is keyed by the book's id (printed by describe.mjs and in books.json). Any field
// can be set: title, author, series, rating, description, subjects, reads, review, cover, hidden,
// and "sameAs" folds a duplicate into another book (see scripts/books/lib.mjs).
//   "the-way-of-kings": { "description": "..." }
//   "some-book": { "hidden": true }   (better in overrides.private.json, so the repo doesn't name it)
//   "a-dnf-book": { "listed": true }  (books I didn't finish are left out unless listed)
//   "a-book": { "review": null }      (keeps a Goodreads review off the page)
import fs from 'node:fs';
import path from 'node:path';
import { DETAILS_FILE, PAGE_DIR, ROOT, readJson, readLibrary, readOverrides } from './lib.mjs';

const { books: library, sources } = readLibrary();
const overrides = readOverrides();
const details = readJson(DETAILS_FILE, {});
const DESCRIPTION_LIMIT = 1500; // Characters; keeps books.json small enough to load at once.

// Some Open Library descriptions use Markdown bold or italics.
const trim = (raw) => {
  const text = raw?.replace(/\*\*|__|(?<=\s|^)\*(?=\S)|(?<=\S)\*(?=\s|$)/g, '').trim();
  if (!text || text.length <= DESCRIPTION_LIMIT) return text || null;
  const cut = text.slice(0, DESCRIPTION_LIMIT);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
};

const books = [];
let hidden = 0;
for (const b of library) {
  const d = details[b.id] ?? {};
  const book = {
    id: b.id,
    title: b.title,
    author: b.author,
    series: b.series,
    seriesNumber: b.seriesNumber,
    status: b.status,
    rating: b.rating,
    format: b.format,
    pages: b.pages,
    published: d.firstPublished ?? b.published,
    reads: b.reads,
    readCount: b.readCount,
    shelves: b.shelves,
    review: b.review,
    description: trim(d.description),
    subjects: (d.subjects ?? []).filter((s) => !/series:|^\[/i.test(s)), // Catalog tags like [series:SJM_Crescent:City].
    people: d.people ?? [],
    places: d.places ?? [],
    // The page tries the cover of the edition I shelved (by ISBN), then the work's cover id.
    isbn: b.isbn13 ?? b.isbn10,
    cover: d.cover ?? null,
    goodreadsId: b.goodreadsId,
    ...overrides[b.id],
  };
  for (const key of ['olKey', 'listed', 'sameAs']) delete book[key];
  if (overrides[b.id]?.hidden || (b.status === 'dnf' && !overrides[b.id]?.listed)) {
    hidden++;
    continue;
  }
  delete book.hidden;
  // Leave out empty fields; most books have no shelves or review.
  for (const [key, value] of Object.entries(book)) if (value == null || (Array.isArray(value) && !value.length)) delete book[key];
  book.reads ??= [];
  books.push(book);
}

for (const id of Object.keys(overrides)) {
  if (!overrides[id].sameAs && !library.some((b) => b.id === id)) console.warn(`overrides.json: no book with id "${id}"`);
}

// Most recently finished first; books with no date at the end, by title.
const lastRead = (b) => b.reads[0]?.end ?? '';
books.sort((a, b) => lastRead(b).localeCompare(lastRead(a)) || a.title.localeCompare(b.title));

const out = path.join(PAGE_DIR, 'books.json');
// Not pretty-printed like the games data: it's ~1,700 books with descriptions, all loaded at once.
fs.mkdirSync(PAGE_DIR, { recursive: true });
fs.writeFileSync(out, JSON.stringify({ builtAt: new Date().toISOString(), sources, books }));

const described = books.filter((b) => b.description).length;
console.log(`Wrote ${books.length} books to ${path.relative(ROOT, out)} (${described} with descriptions); left out ${hidden}.`);
if (!Object.keys(details).length) console.log('No descriptions yet: run npm run books:describe.');
