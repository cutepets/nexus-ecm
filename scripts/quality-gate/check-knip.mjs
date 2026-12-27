import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Record individual findings from main (91e9fcb), independent of line shifts.
const known = new Set(
  readFileSync(new URL('./knip.allow', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/),
);
const result = spawnSync(
  process.execPath,
  ['node_modules/knip/bin/knip.js', '--reporter', 'json'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);
if (result.error) throw result.error;
if (result.status !== 0 && result.status !== 1) throw new Error('Knip failed to run');
const { issues } = JSON.parse(result.stdout);
if (result.status && !issues.length) throw new Error('Knip failed without reporting findings');
let added = 0;
for (const { file, ...categories } of issues) {
  for (const [kind, items] of Object.entries(categories)) {
    for (const { name } of items) {
      const key = [file, kind, name].join(' ');
      if (!known.delete(key)) {
        console.error(key);
        added++;
      }
    }
  }
}
console.log(`Knip found ${added} new issues and ${known.size} stale baseline entries`);
if (added) process.exitCode = 1;
