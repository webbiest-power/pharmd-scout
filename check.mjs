// What the searches have saved so far: which jobs were left out, and why. Judged again by the newest rules.
import { openDb, all, one } from './src/db.ts';
import { classify } from './src/classify/index.ts';
const db = openDb(); const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
const scan = one(db, 'SELECT * FROM scans ORDER BY id DESC LIMIT 1'); console.log(`SCAN ${JSON.stringify(scan)}`);
const HOME = /\b(?:remote|home|virtual|telework|telecommut\w*|nationwide)\b/i; const PHARM = /pharm\.?\s?-?d\b|doctor(?:ate)? (?:of|in) pharmacy|\brph\b|\br\.ph|pharmacist|degree in pharmacy|pharmacy degree/i;
const rows = all(db, "SELECT p.*, e.name AS employer, c.decision, c.version, c.result FROM postings p JOIN employers e ON e.id = p.employer_id LEFT JOIN classifications c ON c.posting_id = p.id WHERE (p.posted_on IS NULL OR p.posted_on >= '2026-11-27')");
console.log(`POSTINGS ${rows.length} from the last 30 days, ${rows.filter((r) => PHARM.test(r.description)).length} mention a pharmacist or PharmD`);
const tally = {}; const lines = { A: [], B: [], R: [], P: [] };
for (const r of rows) {
  if (!PHARM.test(`${r.title} ${r.description}`)) continue;
  const input = { employer: r.employer, title: r.title, description: r.description, locations: parse(r.locations) ?? [], countries: parse(r.countries) ?? [], workTypeLabel: r.work_type_label, employmentLabel: r.employment_label };
  const c = await classify(input, { semantic: null, ai: null }); const key = `${r.version} ${r.decision} -> ${c.decision}`; tally[key] = (tally[key] ?? 0) + 1;
  const label = `${r.title} ${r.locations} ${r.work_type_label ?? ''}`; const line = r.description.split('\n').find((l) => PHARM.test(l)) ?? '';
  const said = `${r.posted_on} | ${r.employer} | ${r.title.slice(0, 90)} | ${r.work_type_label ?? '-'} | ${input.locations.slice(0, 2).join('; ').slice(0, 60)} | ${c.degree?.status} | ${(c.reasons ?? []).join('; ').slice(0, 110)} | ${line.trim().slice(0, 200)} | ${r.url}`;
  const proof = (list) => (list ?? []).slice(0, 2).map((e) => (typeof e === 'string' ? e : e.text).slice(0, 170)).join(' // ');
  if (c.decision === 'publish') lines.P.push(`${r.closed_at ? 'CLOSED ' : ''}${r.link_state} ${said} | QUAL ${proof(c.evidence?.qualification)} | REMOTE ${c.remote?.scope} ${(c.remote?.states ?? []).join('/')} ${proof(c.evidence?.remote ?? c.remote?.evidence)} | LIC ${c.license?.status} ${c.license?.scope} ${(c.license?.states ?? []).join('/')} ${c.license?.timing}`);
  else if (c.decision === 'review') lines.R.push(said);
  else if (c.remote?.status !== 'not remote') lines.A.push(said);
  else if ((c.views ?? []).length > 0 ? HOME.test(label) : HOME.test(label) && /pharmacist|pharm\.?\s?d/i.test(r.title)) lines.B.push(said);
}
console.log(`JUDGED ${JSON.stringify(tally)}`);
for (const [name, list] of Object.entries(lines)) { console.log(`LIST ${name} ${list.length}`); for (const l of list.sort().reverse().slice(0, 260)) console.log(`${name} ${l}`); }
for (const s of all(db, "SELECT s.id, s.last_status, s.last_error, (SELECT COUNT(*) FROM postings p WHERE p.source_id = s.id) AS saved, r.listed, r.reported_total, r.details_fetched, r.details_failed, r.requests, r.coverage_note, r.error FROM sources s LEFT JOIN source_scans r ON r.id = (SELECT MAX(id) FROM source_scans WHERE source_id = s.id) WHERE s.enabled = 1 AND s.connector <> 'workday' ORDER BY s.id")) console.log(`SOURCE ${JSON.stringify(s)}`);
