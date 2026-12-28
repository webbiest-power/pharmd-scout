// What a scheduled run would do now, with the data the last search saved. It never contacts an employer when nothing is due.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { all, openDb } from './src/db.ts';
import { whatIsDue } from './src/worker.ts';
const db = openDb(); for (const r of all(db, 'SELECT id, trigger, status, started_at, finished_at FROM scans ORDER BY id DESC LIMIT 6')) console.log('SCAN', JSON.stringify(r));
const last = Date.parse(all(db, 'SELECT started_at FROM scans ORDER BY id DESC LIMIT 1')[0].started_at);
for (const hours of [0.5, 2, 4, 4.9, 5.1, 6, 8]) console.log(`DUE ${hours} hours after the last start: ${whatIsDue(db, new Date(last + hours * 3600000 + 3600000), 0)?.kind === 'scan'}`);
db.close();
if (Date.now() - last > 4.5 * 3600000) { console.log('RUN not tried: a search would be due'); } else {
  writeFileSync('/tmp/output', ''); const r = spawnSync('npm run -s scan -- --minutes 20 --if-due || [ $? -eq 2 ]', { shell: true, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '/tmp/output' }, timeout: 60000 });
  console.log(`RUN exit ${r.status} | says ${r.stdout.trim().slice(0, 200)} ${r.stderr.trim().slice(0, 200)} | tells the next steps ${readFileSync('/tmp/output', 'utf8').trim()}`);
}
