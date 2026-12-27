// Three things: how each Phenom site writes job addresses, the best way to read CVS in full, and whether the other sites' lists are cut short.
import { PoliteClient, hostTurns } from './src/http.ts';
import { sitemap } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const all = sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap');
const client = (source, system) => new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 90000, minDelayMs: 1000, system, turns });
const other = (async () => {
  for (const source of all.filter((s) => s.options.system !== 'phenom')) {
    const http = client(source); const origin = new URL(source.options.sitemaps[0]).origin; const said = [];
    for (const path of ['/search-jobs', '/en/search-jobs', '/search/?q=', '/jobs', '/en/jobs', '/search-results', '/careers-home/jobs', '/us/en/search-results']) {
      try {
        const page = await http.request(origin + path); if (page.status !== 200) { said.push(`${path} ${page.status}`); continue; }
        const text = page.text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        const total = /data-total-(?:job-)?results="(\d+)"/i.exec(page.text)?.[1] ?? /data-total-results="(\d+)"/i.exec(page.text)?.[1];
        const shown = /(?:of|Showing|found)\s*:?\s*([\d,]{2,7})\b[^.]{0,30}/i.exec(text)?.[0] ?? /([\d,]{2,7})\s+(?:open\s+)?(?:jobs|results|positions|openings)\b/i.exec(text)?.[0];
        said.push(`${path} 200 total ${total ?? '-'} "${(shown ?? '').slice(0, 60)}"`); if (total || shown) break;
      } catch (e) { said.push(`${path} ${e.message.slice(0, 70)}`); }
    }
    console.log(`OTHER ${source.id}: ${said.join(' | ')}`);
  }
})();
for (const source of all.filter((s) => s.options.system === 'phenom')) {
  const http = client(source, 'phenom'); const site = new URL(source.options.sitemaps[0]); const [, country, lang] = site.pathname.split('/');
  const ask = async (more) => {
    const json = { lang: `${lang}_${country}`, deviceType: 'desktop', country, pageName: 'search-results', ddoKey: 'refineSearch', sortBy: 'Most recent', subsearch: '', from: 0, jobs: true, counts: true, all_fields: ['remote', 'country', 'state', 'category'], size: 500, clearAll: false, jdsource: 'facets', isSliderEnable: false, pageId: 'page20', siteType: 'external', keywords: '', global: true, selected_fields: {}, sort: { order: 'desc', field: 'postedDate' }, locationData: {}, ...more };
    const page = await http.request(`${site.origin}/widgets`, { method: 'POST', json, accept: 'application/json', maxBytes: 80_000_000 });
    let data = null; try { data = JSON.parse(page.text)?.refineSearch; } catch {}
    return { status: page.status, total: data?.totalHits, jobs: data?.data?.jobs ?? [], facets: data?.data?.aggregations ?? [], bytes: page.text.length };
  };
  try {
    const { jobs: listed } = await sitemap.list({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
    const few = await ask({ size: 10 }); const j = few.jobs[0];
    const mine = listed.filter((l) => [j.jobId, j.reqId, j.jobSeqNo].some((id) => id && l.url.toUpperCase().includes(`/${String(id).toUpperCase()}/`))).map((l) => l.url);
    console.log(`${source.id}: list e.g. ${listed[5]?.url} ;; jobId ${j.jobId} reqId ${j.reqId} seq ${j.jobSeqNo} | ${j.title} -> ${mine.slice(0, 3).join(' ') || 'not in the list'}`);
    if (source.id === 'cvs-careers') {
      console.log('  FACETS ' + JSON.stringify(few.facets.map((f) => [f.field, Object.entries(f.value ?? {}).slice(0, 12)])).slice(0, 1500));
      for (const size of [1000, 2000, 5000]) { const got = await ask({ size }); console.log(`  size ${size}: got ${got.jobs.length}, ${new Set(got.jobs.map((x) => x.jobSeqNo)).size} different, ${Math.round(got.bytes / 1e6)} MB, last ${String(got.jobs.at(-1)?.postedDate).slice(0, 10)}`); }
      for (const pick of [{ remote: ['Remote'] }, { remote: ['Remote/Hybrid'] }, { remote: ['On-Site'], state: ['Texas'] }, { state: ['Texas'] }]) { const got = await ask({ selected_fields: pick }); console.log(`  only ${JSON.stringify(pick)}: total ${got.total}, got ${got.jobs.length}, ${new Set(got.jobs.map((x) => x.jobSeqNo)).size} different`); }
      const word = await ask({ keywords: 'PharmD remote' }); console.log(`  PharmD remote: total ${word.total}, labels ${JSON.stringify(word.jobs.reduce((n, x) => { n[x.remote] = (n[x.remote] ?? 0) + 1; return n; }, {}))}`);
      const both = await ask({ keywords: 'PharmD', selected_fields: { remote: ['Remote'] } }); console.log(`  PharmD, only Remote: total ${both.total}: ${both.jobs.map((x) => `${x.reqId} ${x.title} ${String(x.postedDate).slice(0, 10)}`).join(' ;; ').slice(0, 1800)}`);
    }
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
}
await other;
