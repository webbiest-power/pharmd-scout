// What the newest rules change for the jobs saved so far, and every match and unclear job, for reading by eye.
import { openDb, all, one } from './src/db.ts';
import { classify } from './src/classify/index.ts';
const db = openDb(); const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
const PHARM = /pharm\.?\s?-?ds?\b|doctor(?:ate)? (?:of|in) pharmacy|\brph\b|\br\.ph|pharmacist|degree in pharmacy|pharmacy degree/i;
const rows = all(db, "SELECT p.*, e.name AS employer, c.decision, c.version, c.result FROM postings p JOIN employers e ON e.id = p.employer_id LEFT JOIN classifications c ON c.posting_id = p.id WHERE (p.posted_on IS NULL OR p.posted_on >= '2026-11-27')");
console.log(`POSTINGS ${rows.length} from the last 30 days, ${rows.filter((r) => PHARM.test(r.description)).length} mention a pharmacist or PharmD`);
const tally = {}; const lines = { CHANGED: [], MATCH: [], UNCLEAR: [] };
for (const r of rows) {
  if (!PHARM.test(`${r.title} ${r.description}`)) continue;
  const input = { employer: r.employer, title: r.title, description: r.description, locations: parse(r.locations) ?? [], countries: parse(r.countries) ?? [], workTypeLabel: r.work_type_label, employmentLabel: r.employment_label };
  const c = await classify(input, { semantic: null, ai: null }); const old = parse(r.result) ?? {}; const key = `${r.version} ${r.decision} -> ${c.decision}`; tally[key] = (tally[key] ?? 0) + 1;
  const said = `${r.posted_on} | ${r.employer} | ${r.title.slice(0, 100)} | ${r.work_type_label ?? '-'} | ${input.locations.slice(0, 2).join('; ').slice(0, 60)} | ${c.degree?.status}`;
  const ev = (list) => (list ?? []).slice(0, 3).map((e) => `${e.proves ? `[${e.proves}] ` : ""}${e.text}`.slice(0, 170)).join(' // ');
  const full = `${said} | ${(c.reasons ?? []).join('; ').slice(0, 160)} | ${ev(c.evidence?.qualification)} | REMOTE ${c.remote?.scope} ${(c.remote?.states ?? []).join('/').slice(0, 60)} ${ev(c.evidence?.remote)} | near office: ${c.remote?.officeIfNearby ?? '-'} | travel ${c.travel?.maxPercent ?? '-'} | LIC ${c.license?.status} ${c.license?.scope} ${(c.license?.states ?? []).join('/')} ${c.license?.timing} | ${r.closed_at ? 'CLOSED' : r.link_state} | ${r.url}`;
  if (r.decision && (r.decision !== c.decision || old.degree?.status !== c.degree?.status) && (r.decision !== 'exclude' || c.decision !== 'exclude')) lines.CHANGED.push(`${r.decision} ${old.degree?.status} -> ${c.decision} ${full} | BEFORE ${(old.reasons ?? []).join('; ').slice(0, 120)}`);
  if (c.decision === 'publish') lines.MATCH.push(full); else if (c.decision === 'review') lines.UNCLEAR.push(full);
}
console.log(`JUDGED ${JSON.stringify(tally)}`);
for (const [name, list] of Object.entries(lines)) { console.log(`LIST ${name} ${list.length}`); for (const l of list.sort().reverse()) console.log(`${name} ${l}`); }
const w = one(db, "SELECT * FROM postings WHERE url LIKE '%R2621809%'"); console.log(`WAREHOUSE ${w ? w.description.replace(/\s+/g, ' ').slice(0, 2400) : 'not read yet'}`);
