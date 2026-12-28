// Does the page print another posting date than the one in its search-engine data?
import { all, openDb } from './src/db.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting, pageText } from './src/html.ts';
import { systemRecord } from './src/connectors/sitemap.ts';
import { parseEmployerDate } from './src/dates.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const zone = 'America/New_York';
const turns = hostTurns(); const db = openDb(); const sources = sourcesOf(loadRegistry()).filter((s) => ['sitemap', 'icims'].includes(s.connector));
const DATE = '(\\d{1,2}/\\d{1,2}/\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|[A-Z][a-z]{2,8}\\.? \\d{1,2},? \\d{4}|\\d{1,2}[ -][A-Z][a-z]{2,8}[ -]\\d{4})';
const LABEL = new RegExp(`((?:original )?(?:date posted|posted date|posting date|post date|posted on|date published|published|posted|posting start date|job posted)):?\\s*(?:on )?\\s*${DATE}`, 'gi');
const work = async (s) => {
  const http = new PoliteClient({ allowedHosts: s.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: s.minDelayMs ?? 1000, turns, system: s.options.system ?? '' });
  const shown = all(db, "SELECT p.*, c.decision FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE p.source_id = ? AND c.decision IN ('publish','review') AND p.closed_at IS NULL AND p.posted_on >= '2026-11-27'", s.id);
  const sample = all(db, "SELECT *, 'sample' AS decision FROM postings WHERE source_id = ? AND posted_on >= '2026-12-14' AND closed_at IS NULL ORDER BY id * 7919 % 1009 LIMIT 14", s.id);
  const seen = new Set(); const tally = { same: 0, printedEarlier: 0, printedLater: 0, noPrinted: 0, failed: 0 };
  for (const p of [...shown, ...sample]) {
    if (seen.has(p.url)) continue; seen.add(p.url);
    try {
      const page = await http.request(p.url + (s.options.detailSuffix ?? '')); const text = pageText(page.text); const found = [...text.matchAll(LABEL)].map((m) => ({ words: m[0].replace(/\s+/g, ' '), on: parseEmployerDate(m[2], zone).on }));
      const data = parseEmployerDate(findJobPosting(page.text)?.datePosted, zone).on; const record = parseEmployerDate(systemRecord(page.text)?.posted, zone).on; const printed = found.find((f) => f.on)?.on ?? null;
      const kind = !printed ? 'noPrinted' : printed === p.posted_on ? 'same' : printed < p.posted_on ? 'printedEarlier' : 'printedLater'; tally[kind] += 1;
      if (kind !== 'same' && (kind !== 'noPrinted') || (p.decision !== 'sample')) console.log(`${p.decision === 'sample' ? 'sample' : 'SHOWN'} ${s.id} | ${kind} | app ${p.posted_on} | data ${data} | record ${record ?? '-'} | printed ${found.map((f) => `${f.words} = ${f.on}`).slice(0, 4).join(' ; ') || '-'} | ${p.title.slice(0, 60)} | ${p.url}`);
      if (tally.noPrinted === 1 && kind === 'noPrinted') console.log(`   near "post": ${(text.match(/.{0,40}\bpost(?:ed|ing)\b.{0,40}/gi) ?? []).slice(0, 4).join(' || ')}`);
    } catch (e) { tally.failed += 1; if (p.decision !== 'sample') console.log(`SHOWN ${s.id} | failed ${e.message} | ${p.url}`); }
  }
  console.log(`DATES ${s.id} ${JSON.stringify(tally)}`);
};
const queue = [...sources]; await Promise.all(Array.from({ length: 10 }, async () => { for (let s = queue.shift(); s; s = queue.shift()) await work(s).catch((e) => console.log(`DATES ${s.id} failed ${e.message}`)); }));
