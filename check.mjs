// Phenom pages hold a posting twice: the form for search engines and the hiring system's record, which people see. Do they still say the same?
import { readFileSync } from 'node:fs';
import { all, openDb } from './src/db.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, decodeEntities, findJobPosting, htmlToBlocks, scriptObject } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const db = openDb();
const phenom = new Set(all(db, "SELECT id FROM sources WHERE connector = 'phenom'").map((r) => r.id));
const listed = JSON.parse(readFileSync('urls.json', 'utf8')).map(([, title, url]) => ({ url, title }));
const known = new Map(all(db, 'SELECT url, source_id, posted_on FROM postings').map((r) => [r.url, r]));
const pick = listed.filter((x) => phenom.has(known.get(x.url)?.source_id));
// And a sample of other recent jobs, spread over the sites.
const extra = all(db, `SELECT url, title, source_id, posted_on FROM (SELECT p.*, ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY posted_on DESC, id) AS n FROM postings p WHERE closed_at IS NULL AND posted_on BETWEEN '2026-12-08' AND '2026-12-27') WHERE n IN (1, 40, 200)`).filter((r) => phenom.has(r.source_id) && !pick.some((p) => p.url === r.url));
console.log(`LISTED ${pick.length} EXTRA ${extra.length}`);
const markup = (d) => (/<\w/.test(d) ? d : decodeEntities(d)).replace(/&amp;(#x?[0-9a-f]+;)/gi, '&$1');
const words = (html) => blocksToText(htmlToBlocks(markup(html))).replace(/\s+/g, ' ').trim();
const tally = { same: 0, title: 0, text: 0, noData: 0, noRecord: 0, failed: 0 };
const one = async ({ url, title }, kind) => {
  const host = new URL(url).host; const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(url); const data = findJobPosting(page.text); const job = scriptObject(page.text, 'phApp.ddo')?.jobDetail?.data?.job;
    if (!job?.description) { tally.noRecord += 1; console.log(`NO RECORD ${kind} | ${title.slice(0, 70)} | data ${Boolean(data)} | ${page.status} | ${url}`); return; }
    if (!data) { tally.noData += 1; console.log(`NO DATA ${kind} | ${title.slice(0, 70)} | ${url}`); return; }
    const [a, b] = [words(String(data.description ?? '')), words(String(job.description))]; const [ta, tb] = [String(data.title).trim(), String(job.title).trim()];
    const sameTitle = ta.replace(/\s+/g, ' ').toLowerCase() === tb.replace(/\s+/g, ' ').toLowerCase(); const plain = (t) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase(); const sameText = plain(a) === plain(b);
    if (sameTitle && sameText) { tally.same += 1; return; }
    if (!sameTitle) tally.title += 1; if (!sameText) tally.text += 1;
    let at = 0; const [pa, pb] = [plain(a), plain(b)]; while (at < Math.min(pa.length, pb.length) && pa[at] === pb[at]) at += 1;
    console.log(`DIFFERENT ${kind} | title ${JSON.stringify(ta.slice(0, 90))} / ${JSON.stringify(tb.slice(0, 90))} | length ${a.length} / ${b.length} | datePosted ${data.datePosted} / ${job.postedDate} ${job.dateCreated ?? ''} | ${url}`);
    if (!sameText) console.log(`   first difference: data "${pa.slice(Math.max(0, at - 40), at + 90)}" / record "${pb.slice(Math.max(0, at - 40), at + 90)}"`);
    for (const [name, t] of [['data', a], ['record', b]]) { const m = /\d+\+?\s*(?:or more\s+)?years[^.]{0,60}/i.exec(t); console.log(`   ${name}: ${m?.[0] ?? '-'}`); }
  } catch (e) { tally.failed += 1; console.log(`FAILED ${kind} | ${title.slice(0, 70)} | ${e.message} | ${url}`); }
};
const queue = [...pick.map((x) => [x, 'listed']), ...extra.map((x) => [x, 'other'])];
await Promise.all(Array.from({ length: 8 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await one(...next); }));
console.log(`TALLY ${JSON.stringify(tally)}`);
