// Syncs owned GOG games from the GOG Galaxy 2.0 desktop app's local database.
// Galaxy fetches playtime from GOG's servers, so this covers play on any PC,
// but only for games launched through Galaxy. Close Galaxy before syncing.
// Override the database location with GALAXY_DB in .env.local if needed.
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { loadEnv, writePlatform, downloadCover, toIso } from './lib.mjs';

loadEnv();
const dbPath = process.env.GALAXY_DB || 'C:/ProgramData/GOG.com/Galaxy/storage/galaxy-2.0.db';
if (!fs.existsSync(dbPath)) {
  console.error(`No GOG Galaxy database at ${dbPath}. Install GOG Galaxy 2.0 and sign in, or set GALAXY_DB.`);
  process.exit(1);
}

// Galaxy writes to a write-ahead log (galaxy-2.0.db-wal) that it doesn't always merge back
// into the main file. sql.js can't read that log, so apply its committed pages ourselves.
// Format: https://www.sqlite.org/fileformat.html#the_write_ahead_log
function applyWal(db, wal) {
  if (!wal || wal.length < 32) return db;
  const magic = wal.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return db;
  const word = magic === 0x377f0683 ? (b, o) => b.readUInt32BE(o) : (b, o) => b.readUInt32LE(o);
  const checksum = (buf, start, end, [s0, s1]) => {
    for (let o = start; o < end; o += 8) {
      s0 = (s0 + word(buf, o) + s1) >>> 0;
      s1 = (s1 + word(buf, o + 4) + s0) >>> 0;
    }
    return [s0, s1];
  };
  const pageSize = wal.readUInt32BE(8);
  const [salt1, salt2] = [wal.readUInt32BE(16), wal.readUInt32BE(20)];
  let sum = checksum(wal, 0, 24, [0, 0]);
  if (sum[0] !== wal.readUInt32BE(24) || sum[1] !== wal.readUInt32BE(28)) return db;

  const pending = new Map();
  const committed = new Map();
  let dbPages = 0;
  for (let o = 32; o + 24 + pageSize <= wal.length; o += 24 + pageSize) {
    if (wal.readUInt32BE(o + 8) !== salt1 || wal.readUInt32BE(o + 12) !== salt2) break;
    sum = checksum(wal, o, o + 8, sum);
    sum = checksum(wal, o + 24, o + 24 + pageSize, sum);
    if (sum[0] !== wal.readUInt32BE(o + 16) || sum[1] !== wal.readUInt32BE(o + 20)) break;
    pending.set(wal.readUInt32BE(o), wal.subarray(o + 24, o + 24 + pageSize));
    const commitSize = wal.readUInt32BE(o + 4);
    if (commitSize) {
      for (const [pg, data] of pending) committed.set(pg, data);
      pending.clear();
      dbPages = commitSize;
    }
  }
  if (!committed.size) return db;

  const out = Buffer.alloc(dbPages * pageSize);
  db.copy(out, 0, 0, Math.min(db.length, out.length));
  for (const [pg, data] of committed) if (pg <= dbPages) data.copy(out, (pg - 1) * pageSize);
  out[18] = out[19] = 1; // Mark as a plain (non-WAL) database for sql.js.
  console.log(`Applied ${committed.size} pending pages from Galaxy's write-ahead log.`);
  return out;
}

const walPath = `${dbPath}-wal`;
const bytes = applyWal(fs.readFileSync(dbPath), fs.existsSync(walPath) ? fs.readFileSync(walPath) : null);
const SQL = await initSqlJs();
const db = new SQL.Database(bytes);
const rows = (sql, params = []) => {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
};

// GamePieces holds one JSON blob per (release, kind of detail).
const pieceType = Object.fromEntries(rows('SELECT id, type FROM GamePieceTypes').map((r) => [r.type, r.id]));
const pieces = (type) => {
  const map = new Map();
  for (const r of rows('SELECT releaseKey, value FROM GamePieces WHERE gamePieceTypeId = ?', [pieceType[type]])) {
    map.set(r.releaseKey, JSON.parse(r.value));
  }
  return map;
};
const titles = pieces('title');
const originalTitles = pieces('originalTitle');
const images = pieces('originalImages');
const parents = pieces('parent'); // Only DLCs have a parent.
const releases = pieces('allGameReleases');
const minutes = new Map(rows('SELECT releaseKey, minutesInGame FROM GameTimes').map((r) => [r.releaseKey, r.minutesInGame]));
const lastPlayed = new Map(rows('SELECT gameReleaseKey, lastPlayedDate FROM LastPlayedDates').map((r) => [r.gameReleaseKey, r.lastPlayedDate]));

const owned = rows("SELECT DISTINCT releaseKey FROM LibraryReleases WHERE releaseKey LIKE 'gog\\_%' ESCAPE '\\'")
  .map((r) => r.releaseKey)
  .filter((key) => !parents.has(key));

const games = [];
for (const key of owned) {
  const id = key.slice('gog_'.length);
  const playtimeMinutes = minutes.get(key) ?? 0;
  const played = lastPlayed.get(key);
  games.push({
    platform: 'gog',
    platformId: id,
    title: titles.get(key)?.title ?? originalTitles.get(key)?.title ?? `GOG game ${id}`,
    playtimeMinutes,
    lastPlayed: played ? toIso(played.replace(' ', 'T') + 'Z') : null,
    cover: playtimeMinutes > 0 ? await downloadCover(`gog-${id}`, [images.get(key)?.verticalCover]) : null,
    // The same game's ids on other stores, for matching copies across platforms.
    otherReleases: (releases.get(key)?.releases ?? []).filter((r) => !r.startsWith('gog_')),
  });
}

writePlatform('gog', games);
