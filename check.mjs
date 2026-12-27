// What the newest rules change for the jobs saved so far, fact by fact.
import { openDb, all } from './src/db.ts';
import { classify } from './src/classify/index.ts';
const db = openDb(); const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
const facts = (c) => ({ decision: c.decision, degree: `${c.degree?.status}${c.degree?.unclear ? ' (unclear)' : ''}`, license: c.license ? `${c.license.status}/${c.license.scope}/${(c.license.states ?? []).join(',')}/${c.license.timing}${c.license.anotherLater ? '/another later' : ''}${c.license.alsoResidence ? '/and home state' : ''}${c.license.unclear ? '/unclear' : ''}` : '', where: c.remote ? `${c.remote.scope} ${(c.remote.states ?? []).join(',')}` : '', near: c.remote?.officeIfNearby ?? '', visits: c.remote?.onsiteAtTimes ?? '', pay: c.pay ? `${c.pay.min}-${c.pay.max}/${c.pay.unit}` : '', travel: c.travel ? `${c.travel.maxPercent}: ${c.travel.text}` : '', hours: (c.hours ?? []).map((h) => h.text).join(' ; '), deadline: c.deadline ? `${c.deadline.on}${c.deadline.estimated ? ' est' : ''}` : '', reasons: (c.reasons ?? []).join('; ') });
const rows = all(db, "SELECT p.*, e.name AS employer, c.version, c.result FROM postings p JOIN employers e ON e.id = p.employer_id JOIN classifications c ON c.posting_id = p.id WHERE (p.posted_on IS NULL OR p.posted_on >= '2026-11-27') AND (p.description LIKE '%pharm%' OR p.title LIKE '%pharm%')");
let shown = 0, same = 0; const tally = {};
for (const r of rows) {
  const input = { employer: r.employer, title: r.title, description: r.description, locations: parse(r.locations) ?? [], countries: parse(r.countries) ?? [], workTypeLabel: r.work_type_label, employmentLabel: r.employment_label };
  const before = facts(parse(r.result) ?? {}), after = facts(await classify(input, { semantic: null, ai: null })); const key = `${before.decision} -> ${after.decision}`; tally[key] = (tally[key] ?? 0) + 1;
  if (before.decision === 'exclude' && after.decision === 'exclude') continue;
  const diff = Object.keys(after).filter((k) => before[k] !== after[k]); shown += 1; if (diff.length === 0) { same += 1; continue; }
  console.log(`DIFF ${r.employer} | ${r.title.slice(0, 80)} | ${r.posted_on} | ${after.decision} | ${diff.map((k) => `${k}: ${String(before[k]).slice(0, 110)} => ${String(after[k]).slice(0, 130)}`).join(' || ')} | ${r.url.split('/').slice(-2).join('/').slice(-60)}`);
}
console.log(`TALLY ${JSON.stringify(tally)} shown or unclear ${shown}, unchanged ${same}`);
