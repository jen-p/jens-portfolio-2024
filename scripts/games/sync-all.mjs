// Runs every platform sync that is set up in .env.local, then the build.
// A platform that fails keeps its last synced data, so one expired token
// doesn't stop the others.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadEnv } from './lib.mjs';

loadEnv();
const syncs = [
  ['steam', process.env.STEAM_API_KEY && process.env.STEAM_ID],
  ['gog', fs.existsSync(process.env.GALAXY_DB || 'C:/ProgramData/GOG.com/Galaxy/storage/galaxy-2.0.db')],
  ['ea', process.env.EA_TOKEN],
  ['epic', fs.existsSync('.env.epic.local')],
  ['playstation', process.env.PSN_NPSSO],
  ['xbox', process.env.XBOX_API_KEY],
];

const failed = [];
for (const [platform, ready] of syncs) {
  if (!ready) {
    console.log(`\n— ${platform}: not set up, skipping`);
    continue;
  }
  console.log(`\n— ${platform}`);
  const run = spawnSync(process.execPath, [`scripts/games/sync-${platform}.mjs`], { stdio: 'inherit' });
  if (run.status !== 0) failed.push(platform);
}

console.log('\n— build');
spawnSync(process.execPath, ['scripts/games/build.mjs'], { stdio: 'inherit' });

if (process.env.STEAMGRIDDB_API_KEY) {
  console.log('\n— covers');
  spawnSync(process.execPath, ['scripts/games/covers.mjs'], { stdio: 'inherit' });
} else {
  console.log('\n— covers: STEAMGRIDDB_API_KEY not set, skipping');
}
if (failed.length) {
  console.log(`\nFailed: ${failed.join(', ')}. Their previous data was used.`);
  process.exitCode = 1;
}
