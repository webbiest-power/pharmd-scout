// The qualification parts of five postings whose cards look wrong.
import { openDb, all } from './src/db.ts';
import { textToBlocks } from './src/html.ts';
import { toSegments } from './src/classify/text.ts';
const db = openDb();
for (const id of ['103685049936', 'jobs/8446526', 'AHEAHUUS33212', 'prn-pharmacist-remote', '104451115712', 'AHEAHUUS46812', 'jobs/8241904003']) for (const r of all(db, 'SELECT * FROM postings WHERE url LIKE ?', `%${id}%`)) {
  console.log(`\nJOB ${r.url} | ${r.title}`);
  for (const s of toSegments(textToBlocks(r.description))) if (!/benefit|equal opp|accommodat/i.test(s.text)) console.log(`   [${s.section}] {${(s.heading ?? '').slice(0, 50)}} ${s.text.slice(0, 200)}`);
}
