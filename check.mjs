// How employers write the last day to apply.
import { openDb, all } from './src/db.ts';
const db = openDb(); const DATE = String.raw`(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`;
const line = new RegExp(String.raw`[^\n]{0,110}\b(?:clos(?:e|es|ed|ing)|deadline|apply\s+by|until|through|expires?|no\s+later\s+than|submitted\s+by|end(?:s|ing)?)\b[^\n]{0,60}?${DATE}[^\n]{0,30}`, 'i');
const seen = {}; const counts = {};
for (const r of all(db, "SELECT p.title, p.description, p.url, p.closes_on, c.decision, e.name AS employer FROM postings p JOIN employers e ON e.id = p.employer_id JOIN classifications c ON c.posting_id = p.id WHERE p.posted_on >= '2026-11-27'")) {
  const m = line.exec(r.description); if (!m) { if (r.decision === 'publish' && r.closes_on) counts.structured = (counts.structured ?? 0) + 1; continue; }
  counts[r.employer] = (counts[r.employer] ?? 0) + 1; seen[r.employer] ??= [];
  if (r.decision === 'publish') console.log(`SHOWN ${r.employer} | ${r.title.slice(0, 60)} | field ${r.closes_on} | ${m[0].trim()}`);
  else if (seen[r.employer].length < 3 && !seen[r.employer].some((x) => x.slice(0, 40) === m[0].trim().slice(0, 40))) { seen[r.employer].push(m[0].trim()); console.log(`OTHER ${r.employer} | field ${r.closes_on} | ${m[0].trim()}`); }
}
console.log(`COUNTS ${JSON.stringify(counts)}`);
