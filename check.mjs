// Every job two employers posted from December 20 to 26, from the complete list behind each site's own search page. Read by eye.
import { readFileSync } from 'node:fs';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const known = new Set([...JSON.parse(readFileSync('audit/answer-key-live.json', 'utf8')).jobs.map((job) => job.requisitionId)]);
const WIDE = /degree|pharm|licen[sc]|doctor|\bM\.?D\b|ph\.?\s?d|clinical (?:back|exp)|remote|virtual|\bhome\b|hybrid|on-?site|in-person|\boffice\b(?! (?:suite|365))|travel|territor|field/i;
for (const [name, host] of [['cigna', 'jobs.thecignagroup.com'], ['cencora', 'careers.cencora.com']]) {
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 3, timeoutMs: 60000, minDelayMs: 1200, turns: hostTurns() });
  const jobs = new Map(); let total = 1;
  for (let from = 0; from < total; from += 500) {
    const answer = await http.request(`https://${host}/widgets`, { method: 'POST', accept: 'application/json', maxBytes: 60_000_000, json: { lang: 'en_us', country: 'us', deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch', jobs: true, counts: true, all_fields: ['category'], selected_fields: {}, keywords: '', from, size: 500, sort: { order: 'desc', field: 'dateCreated' }, sortBy: '', subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {} } });
    const found = JSON.parse(answer.text).refineSearch; total = found.totalHits;
    for (const job of found.data.jobs) jobs.set(job.jobSeqNo, job);
  }
  const week = [...jobs.values()].filter((job) => { const d = String(job.postedDate).slice(0, 10); return d >= '2026-12-20' && d <= '2026-12-26'; });
  console.log(`LIST ${name}: ${jobs.size} of ${total}; posted Dec 20 to 26: ${week.length}; already in the key: ${week.filter((job) => known.has(String(job.jobId ?? job.reqId))).length}`);
  for (const job of week.sort((a, b) => String(a.country).localeCompare(String(b.country)) || String(a.title).localeCompare(String(b.title)))) {
    const id = String(job.jobId ?? job.reqId); const day = String(job.postedDate).slice(5, 10); if (known.has(id) && id !== 'R2621809') continue;
    const places = [...new Set([job.cityStateCountry, ...(job.multi_location ?? [])])].filter(Boolean).slice(0, 3).join('; ').replace(/, United States of America/g, '');
    const type = ['remote', 'remoteType', 'workplace', 'workplaceType', 'workLocationType', 'locationType'].map((f) => job[f]).filter(Boolean).join('/');
    if (job.country && !/united states/i.test(job.country)) { console.log(`ABROAD ${id} | ${day} | ${job.title} | ${job.country}`); continue; }
    const url = `https://${host}/us/en/job/${id}/${String(job.title).replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '')}`;
    const page = await http.request(url).catch((e) => ({ text: '', status: e.message }));
    const data = [...page.text.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).find((d) => d?.['@type'] === 'JobPosting');
    let html = data?.description ?? ''; if (/&lt;(?:p|div|li|ul)\b/i.test(html)) html = html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
    const lines = blocksToText(htmlToBlocks(html)).split('\n').map((l) => l.trim()).filter(Boolean);
    console.log(`\nJOB ${id} | ${day} | ${job.title} | ${places} | ${type || '-'} | ${lines.length} lines | ${url}${data ? '' : ` | NO DATA ${page.status}`}`);
    for (const line of lines.filter((l) => WIDE.test(l) && !/equal (?:employment )?opportunity|reasonable accommodation|affirmative action|if you will be working at home occasionally|what cencora offers|we provide compensation/i.test(l)).slice(0, 14)) console.log(`   ${line.slice(0, 230)}`);
  }
}
