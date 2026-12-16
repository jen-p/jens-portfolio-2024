// Local rating mode: npm run games:rate, then open http://127.0.0.1:4321
// Serves the games page with clickable stars. Each click saves the rating to
// overrides.json and rebuilds games.json. Stop the server (Ctrl+C) to turn editing off;
// the published page has no server behind it, so it only ever shows read-only stars.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR, PAGE_DIR, readJson, writeOverrides } from './lib.mjs';

const PORT = Number(process.env.GAMES_RATE_PORT) || 4321;
const OVERRIDES = path.join(DATA_DIR, 'overrides.json');
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const send = (res, status, body, type = 'text/plain') => {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(body);
};

function saveRating({ id, rating }) {
  if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
    throw new Error('Rating must be a whole number from 1 to 5, or null to clear it.');
  }
  const { games = [], classics = [] } = readJson(path.join(PAGE_DIR, 'games.json'), {});
  if (![...games, ...classics].some((g) => g.id === id)) throw new Error(`No game with id "${id}".`);

  // Re-read each time, so hand edits made while the server runs aren't lost.
  const overrides = readJson(OVERRIDES, {});
  const fields = { ...overrides[id] };
  if (rating === null) delete fields.rating;
  else fields.rating = rating;
  if (Object.keys(fields).length) overrides[id] = fields;
  else delete overrides[id];
  writeOverrides(OVERRIDES, overrides);

  const build = spawnSync(process.execPath, ['scripts/games/build.mjs'], { encoding: 'utf8' });
  if (build.status !== 0) throw new Error(`Saved, but the rebuild failed:\n${build.stderr}`);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/__edit') return send(res, 200, '{"editing":true}', 'application/json');

  if (url.pathname === '/__rating' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10_000) req.destroy();
    });
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        saveRating(data);
        console.log(`${data.rating === null ? 'Cleared' : `Rated ${data.rating}/5:`} ${data.id}`);
        send(res, 200, 'ok');
      } catch (err) {
        send(res, 400, err.message);
      }
    });
    return;
  }

  // Static files from the page folder only.
  const file = path.join(PAGE_DIR, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(PAGE_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return send(res, 404, 'Not found');
  }
  send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
});

// 127.0.0.1 only: nothing else on the network can reach the editor.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Rating mode: http://127.0.0.1:${PORT}  (Ctrl+C to stop and turn editing off)`);
});
