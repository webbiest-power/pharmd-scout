// The exact wording behind a handful of doubtful calls.
import { openDb, all } from './src/db.ts';
const db = openDb();
const ids = ['94823', 'R1080698', '104489013872', '104061189856', '104498703632', '99874467920', '104947022416', 'R4304/', '305591', '5317346007', '5324565007', '104772599392', 'R-01376338', 'R-440002', 'J289855', 'R1323570', '104943858416', 'R-112778', 'R543688', '104654109760', 'R1323336'];
for (const id of ids) for (const r of all(db, 'SELECT * FROM postings WHERE url LIKE ?', `%${id}%`)) {
  console.log(`\nJOB ${r.url}\n  ${r.title} | ${r.work_type_label} | ${r.locations} | posted ${r.posted_on}`);
  const lines = r.description.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const l of lines) if (/pharm\.?\s?-?ds?\b|doctor of pharmacy|remote|hybrid|on-?site|in-person|virtual|field|territor|region|travel|home|office|commut/i.test(l)) console.log(`   ${l.slice(0, 380)}`);
}
