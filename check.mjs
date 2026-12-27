// The exact wording behind one doubtful call.
import { openDb, all } from './src/db.ts';
const db = openDb();
for (const r of all(db, "SELECT * FROM postings WHERE url LIKE '%J291540%'")) for (const m of r.description.matchAll(/[^.\n]{0,300}(?:remote|hybrid|50 miles)[^.\n]{0,300}/gi)) console.log(`WORDS ${m[0].trim()}`);
