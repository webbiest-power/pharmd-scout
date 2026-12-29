// What the newest rules change for the jobs saved so far, fact by fact.
import { openDb, all } from './src/db.ts';
import { classify } from './src/classify/index.ts';
import { readBackground, readLicense, readPharmacyDegree } from './src/classify/qualify.ts';
import { loadSemanticMatcher } from './src/classify/semantic.ts';
import { textToBlocks } from './src/html.ts';
import { toSegments } from './src/classify/text.ts';
const db = openDb(); const parse = (t) => { try { return JSON.parse(t); } catch { return null; } }; const semantic = await loadSemanticMatcher();
const facts = (c) => ({ decision: c.decision, views: (c.views ?? []).join('+'), degree: `${c.degree?.status}${c.degree?.unclear ? ' (unclear)' : ''}`, license: c.license ? `${c.license.status}/${c.license.scope}/${(c.license.states ?? []).join(',')}/${c.license.timing}${c.license.anotherLater ? '/another later' : ''}${c.license.alsoResidence ? '/and home state' : ''}${c.license.unclear ? '/unclear' : ''}` : '', where: c.remote ? `${c.remote.scope} ${(c.remote.states ?? []).join(',')}` : '', near: c.remote?.officeIfNearby ?? '', visits: c.remote?.onsiteAtTimes ?? '', pay: c.pay ? `${c.pay.min}-${c.pay.max}/${c.pay.unit}` : '', travel: c.travel ? `${c.travel.maxPercent}: ${c.travel.text}` : '', hours: (c.hours ?? []).map((h) => h.text).join(' ; '), deadline: c.deadline ? `${c.deadline.on}${c.deadline.estimated ? ' est' : ''}` : '', reasons: (c.reasons ?? []).join('; ') });
const rows = all(db, "SELECT p.*, e.name AS employer, c.version, c.result FROM postings p JOIN employers e ON e.id = p.employer_id JOIN classifications c ON c.posting_id = p.id WHERE (p.posted_on IS NULL OR p.posted_on >= '2026-11-29') AND p.closed_at IS NULL AND (p.description LIKE '%pharm%' OR p.title LIKE '%pharm%')");
let shown = 0, same = 0; const tally = {}; const texts = new Map(); const started = Date.now();
for (const r of rows) {
  const input = { employer: r.employer, title: r.title, description: r.description, locations: parse(r.locations) ?? [], countries: parse(r.countries) ?? [], workTypeLabel: r.work_type_label, employmentLabel: r.employment_label };
  const old = parse(r.result) ?? {}; const now = await classify(input, { semantic, ai: null });
  const before = facts(old), after = facts(now); const key = `${before.decision} -> ${after.decision}`; tally[key] = (tally[key] ?? 0) + 1;
  // Every sentence the new reading counts, wherever the job is, once each.
  if (/pharmacist/i.test(r.description)) for (const f of readBackground(toSegments(textToBlocks(r.description)))) { const t = `${f.status} | ${f.segment.section} | ${f.segment.text.slice(0, 260)}`; const at = texts.get(t); if (at) at.n += 1; else texts.set(t, { n: 1, who: `${r.employer} | ${r.title.slice(0, 70)}` }); }
  if (before.decision === 'exclude' && after.decision === 'exclude') { if (old.license && now.license.status !== old.license.status) { const f = readLicense(toSegments(textToBlocks(r.description))).find((x) => x.status === now.license.status); const t = `LICENSE ${old.license.status} -> ${now.license.status} | ${f?.segment.text.slice(0, 240)}`; const at = texts.get(t); if (at) at.n += 1; else texts.set(t, { n: 1, who: `${r.employer} | ${r.title.slice(0, 70)}` }); } continue; }
  const diff = Object.keys(after).filter((k) => before[k] !== after[k]); shown += 1; if (diff.length === 0) { same += 1; continue; }
  console.log(`DIFF ${r.employer} | ${r.title.slice(0, 80)} | ${r.posted_on} | ${after.decision} | ${diff.map((k) => `${k}: ${String(before[k]).slice(0, 110)} => ${String(after[k]).slice(0, 130)}`).join(' || ')} | ${r.url}`);
  for (const e of now.evidence.qualification) console.log(`   ${e.proves}: ${e.text}`);
}
console.log(`TALLY ${JSON.stringify(tally)} of ${rows.length}, shown or unclear ${shown}, unchanged ${same}, ${Date.now() - started} ms`);
for (const [t, x] of [...texts].sort((a, b) => b[1].n - a[1].n)) console.log(`COUNTS ${x.n}x | ${x.who} | ${t}`);
