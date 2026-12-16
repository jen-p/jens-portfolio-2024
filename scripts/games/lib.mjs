// Shared helpers for the games library sync scripts.
// Each sync-<platform>.mjs writes src/data/games/<platform>.json;
// build.mjs merges those with overrides.json into the page's games.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA_DIR = path.join(ROOT, 'src/data/games');
export const PAGE_DIR = path.join(ROOT, 'public/experiments/games');
export const COVERS_DIR = path.join(PAGE_DIR, 'covers');

// Minimal .env.local loader, so the scripts need no extra dependency.
// Real environment variables win over the file.
export function loadEnv() {
  const file = path.join(ROOT, '.env.local');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

export function requireEnv(name, help) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name} in .env.local.\n${help}`);
    process.exit(1);
  }
  return value;
}

export function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

// overrides.json, one game per line so it stays easy to edit by hand:
//   "persona-4": { "rating": 5, "notes": "..." },
export function writeOverrides(file, overrides) {
  const lines = Object.entries(overrides).map(([id, fields]) => {
    const inner = Object.entries(fields).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ');
    return `  ${JSON.stringify(id)}: { ${inner} }`;
  });
  fs.writeFileSync(file, `{\n${lines.join(',\n')}\n}\n`);
}

// Writes one platform's games, sorted for stable diffs between syncs.
export function writePlatform(platform, games) {
  games.sort((a, b) => a.platformId.localeCompare(b.platformId, 'en', { numeric: true }));
  const file = path.join(DATA_DIR, `${platform}.json`);
  writeJson(file, { platform, syncedAt: new Date().toISOString(), games });
  const played = games.filter((g) => g.playtimeMinutes > 0).length;
  console.log(`Wrote ${games.length} ${platform} games (${played} with playtime) to ${path.relative(ROOT, file)}`);
}

// Downloads the first URL that works to covers/<name>.<ext>.
// Returns the page-relative path, or null. Skips covers already on disk.
export async function downloadCover(name, urls, headers = {}) {
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const existing = fs.readdirSync(COVERS_DIR).find((f) => f.startsWith(name + '.'));
  if (existing) return `covers/${existing}`;
  for (const url of urls.filter(Boolean)) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) continue;
      const type = res.headers.get('content-type') || '';
      if (!type.startsWith('image/')) continue;
      const ext = type.includes('webp') ? 'webp' : type.includes('png') ? 'png' : 'jpg';
      fs.writeFileSync(path.join(COVERS_DIR, `${name}.${ext}`), Buffer.from(await res.arrayBuffer()));
      return `covers/${name}.${ext}`;
    } catch {
      // Try the next URL.
    }
  }
  return null;
}

// Stores send placeholder dates near 1970 for "unknown" (Steam: games last played
// before it tracked dates, around 2009), so anything before 1990 counts as no date.
export const toIso = (date) => {
  if (!date) return null;
  const d = new Date(date);
  return d.getUTCFullYear() < 1990 ? null : d.toISOString();
};
