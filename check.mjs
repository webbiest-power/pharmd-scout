// How one employer nests its headings.
import { openDb, all } from './src/db.ts';
import { textToBlocks } from './src/html.ts';
import { toSegments } from './src/classify/text.ts';
const db = openDb();
for (const id of ['J291540', 'J290152', 'J289855']) for (const r of all(db, 'SELECT * FROM postings WHERE url LIKE ?', `%${id}%`)) {
  console.log(`\nJOB ${r.url} | ${r.title}`); let on = false;
  for (const s of toSegments(textToBlocks(r.description))) { if (/education|licens|certif/i.test(s.heading ?? '')) on = true; if (/travel|physical|pay range|disclaimer/i.test(s.heading ?? '')) on = false; if (on) console.log(`   [${s.section}] {${(s.heading ?? '').slice(0, 50)}} ${s.text.slice(0, 160)}`); }
}
