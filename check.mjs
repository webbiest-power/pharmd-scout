// What the job's own record on a brand-new page holds, before the site has added its search-engine data.
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting, scriptObject, blocksToText, htmlToBlocks } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const sources = sourcesOf(loadRegistry());
const slug = (title) => title.replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '') || 'job';
for (const s of sources.filter((x) => x.connector === 'phenom')) {
  const http = new PoliteClient({ allowedHosts: s.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: s.minDelayMs ?? 1000, turns, system: s.options.system ?? '' });
  const base = s.options.site; const { origin, pathname } = new URL(base); const [, country, language] = pathname.split('/');
  try {
    const body = { lang: `${language || 'en'}_${country || 'us'}`, country: country || 'us', deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch', jobs: true, counts: true, all_fields: ['category'], selected_fields: {}, keywords: '', from: 0, size: 60, sort: { order: 'desc', field: 'dateCreated' }, sortBy: '', subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {} };
    const answer = JSON.parse((await http.request(`${origin}/widgets`, { method: 'POST', accept: 'application/json', json: body, maxBytes: 60000000 })).text).refineSearch;
    let without = 0, withData = 0, shown = 0, compared = 0; const lag = {};
    for (const j of answer.data.jobs.slice(0, 16)) {
      const url = `${base}/job/${s.options.addressHas === 'sequence' ? j.jobSeqNo : j.jobId ?? j.reqId}/${slug(j.title)}`;
      try {
        const page = await http.request(url); const posting = findJobPosting(page.text); const job = scriptObject(page.text, 'phApp.ddo')?.jobDetail?.data?.job;
        if (posting) { withData += 1; const d = Math.round((Date.parse(String(posting.datePosted).slice(0, 10)) - Date.parse(String(j.postedDate).slice(0, 10))) / 864e5); lag[d] = (lag[d] ?? 0) + 1; } else without += 1;
        if (!job) { console.log(`  no record: ${url}`); continue; }
        const words = (html) => blocksToText(htmlToBlocks(String(html ?? '')));
        if (posting && compared < 2) { compared += 1; const a = words(/<\w/.test(posting.description) ? posting.description : posting.description), b = words(job.description); console.log(`  SAME? data ${a.length} letters, record ${b.length}; equal ${a.replace(/\s+/g, '') === b.replace(/\s+/g, '')}; data place ${JSON.stringify(posting.jobLocation)?.slice(0, 160)}; data type ${posting.employmentType}; id ${JSON.stringify(posting.identifier)}`); }
        if ((!posting && shown < 1) || (shown < 1 && compared === 1)) {
          if (!posting) shown += 1;
          console.log(`  RECORD ${posting ? 'with data' : 'WITHOUT data'} ${j.title} | ${url}`);
          for (const [k, v] of Object.entries(job)) { if (v === null || v === '' || /^ml_|teaser|industry|latitude|longitude|indeed|structureData$/i.test(k) && k !== 'structureData') continue; const text = typeof v === 'string' ? v : JSON.stringify(v); console.log(`     ${k} (${Array.isArray(v) ? 'list' : typeof v}, ${text.length}): ${text.replace(/\s+/g, ' ').slice(0, k === 'description' ? 60 : 110)}`); }
        }
      } catch (e) { console.log(`  ${e.message}: ${url}`); }
    }
    console.log(`SITE ${s.id}: newest 16: ${without} without data, ${withData} with; days between posting and data ${JSON.stringify(lag)}`);
  } catch (e) { console.log(`SITE ${s.id} failed ${e.message}`); }
}
