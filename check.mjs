// Does the search behind these sites' own search page answer a polite reader, and can it sort by posting date?
import { PoliteClient, hostTurns } from './src/http.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); let shown = 0;
for (const source of sourcesOf(loadRegistry()).filter((s) => s.options.system === 'phenom')) {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1000, system: 'phenom', turns });
  const site = new URL(source.options.sitemaps[0]); const [, country, lang] = site.pathname.split('/');
  const ask = async (keywords, from, size) => {
    const body = { lang: `${lang}_${country}`, deviceType: 'desktop', country, pageName: 'search-results', ddoKey: 'refineSearch', sortBy: 'Most recent', subsearch: '', from, jobs: true, counts: true, all_fields: ['category', 'country', 'state', 'city', 'type'], size, clearAll: false, jdsource: 'facets', isSliderEnable: false, pageId: 'page20', siteType: 'external', keywords, global: true, selected_fields: {}, sort: { order: 'desc', field: 'postedDate' }, locationData: {} };
    const page = await http.request(`${site.origin}/widgets`, { method: 'POST', json: body, accept: 'application/json' });
    let data = null; try { data = JSON.parse(page.text)?.refineSearch; } catch {}
    return { status: page.status, total: data?.totalHits, jobs: data?.data?.jobs ?? [], text: page.text.slice(0, 160) };
  };
  try {
    const all = await ask('', 0, 100); const days = all.jobs.map((j) => String(j.postedDate).slice(0, 10));
    const sorted = days.every((d, i) => i === 0 || days[i - 1] >= d);
    const word = await ask('PharmD', 0, 100);
    console.log(`${source.id}: status ${all.status}, total ${all.total}, got ${all.jobs.length}, ${days[0]} to ${days.at(-1)}, sorted ${sorted}; PharmD ${word.total}, got ${word.jobs.length}${all.total ? '' : ' ' + all.text}`);
    if (all.jobs[0] && shown < 2) { shown += 1; const j = { ...all.jobs[0] }; delete j.ml_job_parser; console.log(JSON.stringify(j).slice(0, 3000)); }
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
}
