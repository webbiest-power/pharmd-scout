// Both checks on the newest saved search: the answer keys, and each employer's own page for the jobs of the last seven days.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { openDb, all, one } from './src/db.ts';
import { classifyPosting } from './src/scan.ts';
import { compareWithKey } from './src/audit.ts';
import { publishedJobs } from './src/feed.ts';
import { pageData } from './scripts/one-page.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, findJobPosting, htmlToBlocks, pageText } from './src/html.ts';
import { readJobPage, systemRecord } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { RULES_VERSION } from './src/classify/index.ts';
const db = openDb(); const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
console.log(`SCAN ${JSON.stringify(one(db, 'SELECT * FROM scans ORDER BY id DESC LIMIT 1'))}`);
let judged = 0; for (const { id } of all(db, "SELECT p.id FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE c.version <> ? AND (p.posted_on IS NULL OR p.posted_on >= '2026-11-27') AND (p.description LIKE '%pharm%' OR p.title LIKE '%pharm%')", RULES_VERSION)) { await classifyPosting(db, id, { semantic: null, ai: null, now: () => new Date() }); judged += 1; }
console.log(`JUDGED AGAIN ${judged} with ${RULES_VERSION}`);
for (const name of ['answer-key-live.json', 'answer-key-week.json']) console.log(`KEY ${name} ${JSON.stringify(compareWithKey(db, JSON.parse(readFileSync(`audit/${name}`, 'utf8'))))}`);
const data = pageData(db, new Date()); const packed = gzipSync(JSON.stringify(data)).toString('base64');
console.log(`JOBS ${data.jobs.length} UNCLEAR ${data.status.review.length}`);
for (let at = 0; at < packed.length; at += 2000) console.log(`DATA ${packed.slice(at, at + 2000)}`);
const sources = sourcesOf(loadRegistry());
for (const j of publishedJobs(db).filter((x) => x.postedOn >= '2026-12-20')) {
  const host = new URL(j.url).host; const source = sources.find((s) => s.hosts.includes(host)) ?? { id: '-', options: {}, hosts: [host] };
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(j.url); const record = systemRecord(page.text); const posting = findJobPosting(page.text);
    let text = ''; try { text = blocksToText(htmlToBlocks(readJobPage({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }, page.text, j.url, null).descriptionHtml)); } catch { text = pageText(page.text); }
    console.log(`\nPAGE ${j.requisitionId} | ${j.employer} | card: ${j.title} | ${j.postedOn} | degree ${j.degree.status} | license ${j.license.status} ${j.license.scope} ${(j.license.states ?? []).join('/')} ${j.license.timing} | ${j.remote.scope} ${(j.remote.states ?? []).join('/')} | pay ${j.pay?.text} | travel ${j.travel?.maxPercent}`);
    console.log(`  now: ${page.status} ${page.finalUrl} | posted ${posting?.datePosted} / ${record?.posted} | open ${record?.open} | label ${record?.workType} | ${(posting?.title ?? '')}`);
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) if (/pharm\.?\s?-?ds?\b|pharmacist|doctor|degree|licens|remote|hybrid|on-?site|in-?person|virtual|\bhome\b|\boffice\b|travel|time zone|\$\d|reside/i.test(line)) console.log(`   ${line.slice(0, 330)}`);
  } catch (e) { console.log(`\nPAGE ${j.requisitionId} | ${j.title} | ${e.message}`); }
}
