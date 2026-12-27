// Remote jobs that mention a pharmacist or PharmD and were left out, among the jobs read since the last review.
import { openDb, all, one } from './src/db.ts';
import { classify } from './src/classify/index.ts';
const db = openDb(); const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
const PHARM = /pharm\.?\s?-?ds?\b|doctor(?:ate)? (?:of|in) pharmacy|\brph\b|\br\.ph|pharmacist|degree in pharmacy|pharmacy degree/i; const HOME = /\b(?:remote|home|virtual|telework|telecommut\w*|nationwide)\b/i;
console.log(`READ ${one(db, "SELECT COUNT(*) AS n FROM postings WHERE posted_on IS NULL OR posted_on >= '2026-11-27'").n} from the last 30 days`);
const rows = all(db, "SELECT p.*, e.name AS employer FROM postings p JOIN employers e ON e.id = p.employer_id WHERE (p.posted_on IS NULL OR p.posted_on >= '2026-11-27') AND p.first_seen_at >= '2026-12-27T22:17:00Z'");
let mention = 0; const left = [];
for (const r of rows) {
  if (!PHARM.test(`${r.title} ${r.description}`)) continue; mention += 1;
  const input = { employer: r.employer, title: r.title, description: r.description, locations: parse(r.locations) ?? [], countries: parse(r.countries) ?? [], workTypeLabel: r.work_type_label, employmentLabel: r.employment_label };
  const c = await classify(input, { semantic: null, ai: null }); if (c.decision !== 'exclude') { console.log(`${c.decision.toUpperCase()} ${r.employer} | ${r.title} | ${r.posted_on} | ${(c.reasons ?? []).join('; ')} | ${r.url}`); continue; }
  const label = `${r.title} ${r.locations} ${r.work_type_label ?? ''}`; const body = /\b(?:fully|100%)\s+remote|remote (?:position|role|opportunity)|work(?:ing)? (?:from home|remotely)|#li-remote/i.test(r.description);
  if (HOME.test(label) || body) left.push(`LEFT ${r.employer} | ${r.title.slice(0, 90)} | ${r.posted_on} | ${r.work_type_label ?? '-'} | ${input.locations.slice(0, 2).join('; ').slice(0, 60)} | ${(c.reasons ?? []).join('; ').slice(0, 90)} | ${(r.description.split('\n').find((l) => PHARM.test(l)) ?? '').trim().slice(0, 190)} | ${r.url.slice(-60)}`);
}
console.log(`NEW ${rows.length}, mention ${mention}, left out although something says remote: ${left.length}`); for (const l of left) console.log(l);
