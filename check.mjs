// Why the newest jobs on some lists cannot be opened, and how current two other lists are.
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting, pageText } from './src/html.ts';
import { closureNotice } from './src/notices.ts';
import { systemRecord } from './src/connectors/sitemap.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const sources = sourcesOf(loadRegistry()); const part = process.env.PART;
const client = (s) => new PoliteClient({ allowedHosts: s.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: s.minDelayMs ?? 1000, turns, system: s.options.system ?? '' });
const slug = (title) => title.replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '') || 'job';
if (part === 'phenom') {
  for (const id of ['humana-careers', 'merck-careers', 'sutter-careers', 'nyp-careers', 'trinity-careers', 'corewell-careers', 'abbott-careers', 'lilly-careers', 'cvs-careers', 'cigna-careers']) {
    const s = sources.find((x) => x.id === id); const http = client(s); const base = s.options.site; const { origin, pathname } = new URL(base); const [, country, language] = pathname.split('/');
    try {
      const body = { lang: `${language}_${country}`, country, deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch', jobs: true, counts: true, all_fields: ['category'], selected_fields: {}, keywords: '', from: 0, size: 100, sort: { order: 'desc', field: 'dateCreated' }, sortBy: '', subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {} };
      const answer = JSON.parse((await http.request(`${origin}/widgets`, { method: 'POST', accept: 'application/json', json: body, maxBytes: 60000000 })).text).refineSearch;
      const jobs = answer.data.jobs.filter((j) => String(j.postedDate ?? '').slice(0, 10) >= '2026-12-24' || String(j.dateCreated ?? '').slice(0, 10) >= '2026-12-26').slice(0, 14);
      console.log(`\nSITE ${id} total ${answer.totalHits}, newest created ${answer.data.jobs[0]?.dateCreated}, looking at ${jobs.length}; fields: ${Object.keys(jobs[0] ?? {}).join(',')}`);
      for (const j of jobs) {
        const key = s.options.addressHas === 'sequence' ? j.jobSeqNo : j.jobId ?? j.reqId;
        const tries = [...new Set([`${base}/job/${key}/${slug(j.title)}`, `${base}/job/${j.jobSeqNo}/${slug(j.title)}`])]; const said = [];
        for (const url of tries) {
          try {
            const page = await http.request(url); const posting = findJobPosting(page.text); const record = systemRecord(page.text);
            said.push(`${page.status} ${page.finalUrl === url ? 'same' : page.finalUrl} data ${posting ? posting.datePosted : 'none'} record ${record ? `${record.posted} open ${record.open}` : 'none'} notice ${(closureNotice(pageText(page.text)) ?? '-').slice(0, 70)} size ${page.text.length}`);
            if (posting) break;
          } catch (e) { said.push(e.message); }
        }
        console.log(`JOB ${j.title.slice(0, 70)} | id ${j.jobId} req ${j.reqId} seq ${j.jobSeqNo} | posted ${j.postedDate} created ${j.dateCreated} updated ${j.dateUpdated ?? j.lastModified ?? '-'} | ${j.cityState ?? j.location ?? j.country} | remote ${j.remote ?? j.remoteType ?? j.workLocationType ?? '-'} | ${tries[0]}\n    ${said.join('\n    ')}`);
      }
    } catch (e) { console.log(`SITE ${id} failed ${e.message}`); }
  }
} else if (part === 'lists') {
  for (const id of ['commonspirit-careers', 'kaiser-careers', 'walgreens-careers', 'uhg-careers', 'elevance-careers', 'geisinger-careers', 'iqvia-careers']) {
    const s = sources.find((x) => x.id === id); const http = client(s);
    try {
      const first = await http.request(s.options.sitemaps[0], { maxBytes: 60000000 }); let text = first.text;
      const parts = [...text.matchAll(/<sitemap\b[^>]*>[\s\S]*?<loc>\s*([^<]+?)\s*<\/loc>[\s\S]*?<\/sitemap>/gi)].map((m) => m[1]); for (const p of parts.slice(0, 12)) text += (await http.request(p, { maxBytes: 60000000 })).text;
      const isJob = new RegExp(s.options.jobUrlPattern, 'i'); const entries = [...text.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)].map((m) => ({ url: /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/i.exec(m[1])?.[1] ?? '', at: /<lastmod>\s*([^<]+?)\s*<\/lastmod>/i.exec(m[1])?.[1] ?? '-' })).filter((e) => isJob.test(e.url));
      const days = {}; for (const e of entries) days[e.at.slice(0, 10)] = (days[e.at.slice(0, 10)] ?? 0) + 1;
      console.log(`\nSITEMAP ${id} ${entries.length} jobs, ${parts.length} parts; last changed ${JSON.stringify(Object.fromEntries(Object.entries(days).sort().slice(-9)))}`);
      const number = (u) => Number(/(\d{3,})\D*$/.exec(u)?.[1] ?? 0); const newest = [...entries].sort((a, b) => number(b.url) - number(a.url));
      for (const e of [...newest.slice(0, 6), ...[...entries].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 4)]) { const page = await http.request(e.url); const posting = findJobPosting(page.text); console.log(`  ${posting?.datePosted ?? 'no data'} | changed ${e.at} | page ${(/(?:date\s+posted|posted(?:\s+on)?|post date)\W{0,12}[\w/, ]{4,24}/i.exec(pageText(page.text)) ?? ['-'])[0].replace(/\s+/g, ' ')} | ${posting?.title ?? '-'} | ${e.url}`); }
      for (const path of ['/search-jobs', '/search-jobs?orderby=date', '/en/search-jobs']) { try { const page = await http.request(new URL(path, s.options.sitemaps[0]).href, { maxBytes: 20000000 }); const total = /data-total-results="(\d+)"/i.exec(page.text)?.[1] ?? /(\d[\d,]*)\s+(?:jobs|results|openings)/i.exec(pageText(page.text))?.[1]; const links = [...new Set([...page.text.matchAll(/href="([^"]+)"/g)].map((m) => new URL(m[1].replace(/&amp;/g, '&'), page.finalUrl).href).filter((u) => isJob.test(u)))]; console.log(`  SEARCH ${path} ${page.status} says ${total} jobs, shows ${links.length}, not in the sitemap ${links.filter((u) => !entries.some((e) => e.url === u)).length}; highest number shown ${Math.max(0, ...links.map(number))} against ${number(newest[0]?.url ?? '')}`); break; } catch (e) { console.log(`  SEARCH ${path}: ${e.message}`); } }
    } catch (e) { console.log(`SITEMAP ${id} failed ${e.message}`); }
  }
}
