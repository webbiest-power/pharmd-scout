// The exact wording behind a handful of doubtful calls.
import { openDb, all } from './src/db.ts';
const db = openDb();
const ids = { '6181552004': /pharm|degree|phd|remote/i, '305591': /pharm|degree|remote|field|territor|region|travel|office|hybrid|on-?site/i, 'R-149130': /home|remote|office|on-?site|in person|campus|clinic\b/i, '104498703632': /remote|region|territor|travel|field|home|office/i, 'senior-pharmacist-hybrid-r': /remote|hybrid|miles|office|home|on-?site/i, 'Lead-Cardiovascular': /degree|pharm|remote|office|hybrid/i, '103685049936': /home|remote|on-?site|office|in person|train/i, 'R-442176': /remote/i };
for (const [id, about] of Object.entries(ids)) for (const r of all(db, 'SELECT * FROM postings WHERE url LIKE ?', `%${id}%`)) {
  console.log(`\nJOB ${r.url}\n  ${r.title} | ${r.work_type_label} | ${r.locations} | posted ${r.posted_on}`);
  for (const l of r.description.split('\n').map((l) => l.trim()).filter(Boolean)) if (about.test(l)) console.log(`   ${l.slice(0, 420)}`);
}
