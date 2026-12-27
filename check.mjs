// The page's own data from the saved search, so the page can be looked at on a small screen before it goes online.
import { gzipSync } from 'node:zlib';
import { openDb, all } from './src/db.ts';
import { classifyPosting } from './src/scan.ts';
import { pageData } from './scripts/one-page.ts';
const db = openDb(); let judged = 0;
for (const { id } of all(db, "SELECT id FROM postings WHERE (posted_on IS NULL OR posted_on >= '2026-11-27') AND (description LIKE '%pharm%' OR title LIKE '%pharm%')")) { await classifyPosting(db, id, { semantic: null, ai: null, now: () => new Date() }); judged += 1; }
const data = pageData(db, new Date());
console.log(`JOBS ${data.jobs.length} UNCLEAR ${data.status.review.length} SOURCES ${data.status.sources.length} JUDGED ${judged}`);
const packed = gzipSync(JSON.stringify(data)).toString('base64');
for (let at = 0; at < packed.length; at += 2000) console.log(`DATA ${packed.slice(at, at + 2000)}`);
