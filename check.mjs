// Is the job's own record on the page as complete as the search-engine data that the app reads today?
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting, scriptObject, blocksToText, htmlToBlocks, decodeEntities } from './src/html.ts';
import { readJobPage } from './src/connectors/sitemap.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const sources = sourcesOf(loadRegistry());
const slug = (title) => title.replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '') || 'job';
const flat = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
for (const s of sources.filter((x) => x.connector === 'phenom')) {
  const http = new PoliteClient({ allowedHosts: s.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: s.minDelayMs ?? 1000, turns, system: s.options.system ?? '' });
  const base = s.options.site; const { origin, pathname } = new URL(base); const [, country, language] = pathname.split('/');
  try {
    const body = { lang: `${language || 'en'}_${country || 'us'}`, country: country || 'us', deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch', jobs: true, counts: true, all_fields: ['category'], selected_fields: {}, keywords: '', from: 40, size: 60, sort: { order: 'desc', field: 'dateCreated' }, sortBy: '', subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {} };
    const answer = JSON.parse((await http.request(`${origin}/widgets`, { method: 'POST', accept: 'application/json', json: body, maxBytes: 60000000 })).text).refineSearch;
    let done = 0;
    for (const j of answer.data.jobs) {
      if (done >= 3) break; if (!/united states|usa/i.test(`${j.country} ${j.cityStateCountry}`)) continue;
      const key = s.options.addressHas === 'sequence' ? j.jobSeqNo : j.jobId ?? j.reqId; const url = `${base}/job/${key}/${slug(j.title)}`;
      try {
        const page = await http.request(url); const posting = findJobPosting(page.text); const job = scriptObject(page.text, 'phApp.ddo')?.jobDetail?.data?.job; if (!posting || !job) continue; done += 1;
        const raw = readJobPage({ source: s, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }, page.text, url, String(j.jobId ?? j.reqId));
        const mine = blocksToText(htmlToBlocks(raw.descriptionHtml)).split('\n').map((l) => l.trim()).filter((l) => flat(l).length > 8);
        const own = flat(blocksToText(htmlToBlocks(/<\w/.test(job.description ?? '') ? job.description : decodeEntities(String(job.description ?? '')))));
        const missing = mine.filter((l) => !own.includes(flat(l)));
        const others = Object.entries(job).filter(([k, v]) => typeof v === 'string' && v.length > 60 && k !== 'description').map(([k, v]) => [k, flat(blocksToText(htmlToBlocks(/<\w/.test(v) ? v : decodeEntities(v))))]);
        const where = {}; for (const l of missing) { const keys = others.filter(([, v]) => v.includes(flat(l))).map(([k]) => k); for (const k of keys.length ? keys : ['nowhere']) where[k] = (where[k] ?? 0) + 1; }
        console.log(`TEXT ${s.id} | ${mine.length} lines, ${missing.length} not in the record's description; found in ${JSON.stringify(where)} | data id ${JSON.stringify(posting.identifier?.value ?? posting.identifier)} job ${job.jobId} req ${job.reqId} | places ${JSON.stringify(raw.locations).slice(0, 200)} countries ${JSON.stringify(raw.countries)} | record: multi ${JSON.stringify((Array.isArray(job.multi_location) ? job.multi_location : [job.multi_location]).slice(0, 2).map((p) => (p && typeof p === 'object' ? { country: p.country, cityState: p.cityState, city: p.city, state: p.state, locationName: p.locationName, address: p.address, cityStateCountry: p.cityStateCountry, location: p.location } : p))).slice(0, 420)} | csc ${job.cityStateCountry} | name ${job.locationName} | country ${job.country} | type ${job.type} / ${raw.employmentLabel}`);
        for (const l of missing.slice(0, 3)) console.log(`     missing: ${l.slice(0, 110)}`);
      } catch (e) { console.log(`  ${e.message}: ${url}`); }
    }
  } catch (e) { console.log(`TEXT ${s.id} failed ${e.message}`); }
}
