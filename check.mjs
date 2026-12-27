// Every card older than a week next to the lines it is based on, for reading by eye.
import { openDb, all, one } from './src/db.ts';
import { classifyPosting } from './src/scan.ts';
import { publishedJobs } from './src/feed.ts';
import { RULES_VERSION } from './src/classify/index.ts';
const db = openDb();
for (const { id } of all(db, "SELECT p.id FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE c.version <> ? AND (p.posted_on IS NULL OR p.posted_on >= '2026-11-27') AND (p.description LIKE '%pharm%' OR p.title LIKE '%pharm%')", RULES_VERSION)) await classifyPosting(db, id, { semantic: null, ai: null, now: () => new Date() });
for (const j of publishedJobs(db).filter((x) => x.postedOn < '2026-12-20')) {
  const p = one(db, 'SELECT * FROM postings WHERE id = ?', j.id); const r = j.remote;
  console.log(`\nCARD ${j.employer} | ${j.title} | ${j.postedOn} | PharmD ${j.degree.status}${j.degree.alsoPreferred ? '+pref' : ''} | LIC ${j.license.status}/${j.license.scope}/${j.license.states.join(',')}/${j.license.timing}${j.license.anotherLater ? '/another later' : ''} | WHERE ${r.scope}(${r.scopeBasis}) ${r.states.join(',')}${r.excludedStates.length ? ` not ${r.excludedStates.join(',')}` : ''} | near: ${r.officeIfNearby ?? '-'} | visits: ${r.onsiteAtTimes ?? '-'} | PAY ${j.pay ? `${j.pay.min}-${j.pay.max}/${j.pay.unit}` : '-'} | TRAVEL ${j.travel ? `${j.travel.maxPercent}: ${j.travel.text}` : '-'} | HOURS ${j.hours.map((h) => `${h.zones.join('/')} ${h.preferred ? 'pref' : ''} ${h.text}`).join(' ; ') || '-'} | TYPE ${j.employment.join('/')} | LABEL ${p.work_type_label} | PLACES ${JSON.parse(p.locations).slice(0, 4).join('; ')}`);
  for (const line of p.description.split('\n').map((l) => l.trim()).filter(Boolean)) if (/pharm\.?\s?-?ds?\b|doctor (?:of|in) pharm|licens|remote|hybrid|on-?site|in-?person|\bhome\b(?! (?:infusion|health|delivery))|\boffice\b(?! (?:suite|365|tools|products|applications|software|\())|travel|time zone|\b(?:E|C|P|M)ST\b|\$\s?\d|reside|commut|must live|states?:/i.test(line) && !/equal (?:employment )?opportunit|accommodation|microsoft office|cookies|privacy/i.test(line)) console.log(`   ${line.slice(0, 260)}`);
}
