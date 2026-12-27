// Jobs both employers posted on December 21, from the complete list behind each site's own search page. Read by eye.
import { readFileSync } from 'node:fs';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const known = new Set(JSON.parse(readFileSync('audit/answer-key-live.json', 'utf8')).jobs.map((job) => job.requisitionId));
for (const [name, host] of [['cencora', 'careers.cencora.com'], ['cigna', 'jobs.thecignagroup.com']]) {
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 3, timeoutMs: 60000, minDelayMs: 1500, turns: hostTurns() });
  const jobs = new Map(); let total = 1;
  for (let from = 0; from < total; from += 500) {
    const answer = await http.request(`https://${host}/widgets`, { method: 'POST', accept: 'application/json', maxBytes: 60_000_000, json: { lang: 'en_us', country: 'us', deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch', jobs: true, counts: true, all_fields: ['category'], selected_fields: {}, keywords: '', from, size: 500, sort: { order: 'desc', field: 'dateCreated' }, sortBy: '', subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {} } });
    const found = JSON.parse(answer.text).refineSearch; total = found.totalHits;
    for (const job of found.data.jobs) jobs.set(job.jobSeqNo, job);
  }
  const day = [...jobs.values()].filter((job) => String(job.postedDate).startsWith('2026-12-21'));
  const dates = {}; for (const job of jobs.values()) { const d = String(job.postedDate).slice(0, 10); if (d >= '2026-12-19') dates[d] = (dates[d] ?? 0) + 1; }
  console.log(`LIST ${name}: ${jobs.size} of ${total}; posted Dec 21: ${day.length}; not in the key: ${day.filter((job) => !known.has(String(job.jobId ?? job.reqId))).length}; per day ${JSON.stringify(dates)}`);
  console.log(`IN KEY BUT NOT LISTED AS DEC 21: ${[...known].filter((id) => [...jobs.values()].some((job) => String(job.jobId ?? job.reqId) === id && !String(job.postedDate).startsWith('2026-12-21'))).join(', ')}`);
  for (const job of day.sort((a, b) => String(a.title).localeCompare(String(b.title)))) {
    const id = String(job.jobId ?? job.reqId);
    if (known.has(id)) { console.log(`KNOWN ${id} | ${job.title} | created ${job.dateCreated}`); continue; }
    const url = `https://${host}/us/en/job/${id}/${String(job.title).replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '')}`;
    console.log(`\nJOB ${id} | ${job.title} | ${job.country} | ${[job.cityStateCountry, ...(job.multi_location ?? [])].slice(0, 4).join('; ')} | type ${job.remote ?? job.workLocation ?? job.remoteType ?? ''} | posted ${job.postedDate} created ${job.dateCreated} | ${url}`);
    const page = await http.request(url).catch((e) => ({ text: '', status: e.message }));
    const data = [...page.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).find((d) => d?.['@type'] === 'JobPosting');
    if (!data) { console.log(`  no job data, status ${page.status}, final ${page.finalUrl}`); continue; }
    console.log(`  date ${data.datePosted} | ${JSON.stringify(data.jobLocation).slice(0, 200)} | ${data.jobLocationType ?? ''}`);
    const lines = blocksToText(htmlToBlocks(data.description)).split('\n').map((l) => l.trim()).filter(Boolean);
    if (job.country && !/united states/i.test(job.country)) { console.log(`  abroad: ${lines.slice(0, 2).join(' / ').slice(0, 200)}`); continue; }
    for (const line of lines) console.log(`   ${line.slice(0, 420)}`);
  }
}
