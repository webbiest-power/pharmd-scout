// Does each site's list hold as many jobs as its own search shows? And which ones does Cencora's list leave out?
import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { scriptObject } from './src/html.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const sources = sourcesOf(loadRegistry()).filter((s) => s.options.system === 'phenom'); const turns = hostTurns();
const only = new Set(['cencora-careers']);
for (const source of sources) {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, minDelayMs: 1000, system: 'phenom', turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const { jobs } = await sitemap.list(context);
    const first = new URL(jobs[0].url); const prefix = first.pathname.split('/job/')[0];
    const search = (from) => `${first.origin}${prefix}/search-results${from ? `?from=${from}&s=1` : ''}`;
    const read = async (from) => { const page = await http.request(search(from)); const found = scriptObject(page.text, 'phApp.ddo')?.eagerLoadRefineSearch; return { status: page.status, total: found?.totalHits, jobs: found?.data?.jobs ?? [] }; };
    const top = await read(0);
    console.log(`${source.id}: list ${jobs.length}, own search ${top.total} (status ${top.status}, ${top.jobs.length} on the page) ${search(0)}`);
    if (!only.has(source.id) || !top.total) continue;
    const ids = new Set(jobs.map((j) => String(j.url).split('/job/')[1].split('/')[0].toUpperCase()));
    const seen = new Map(); let empty = 0;
    for (const j of top.jobs) seen.set(String(j.jobId ?? j.reqId).toUpperCase(), j);
    for (let from = top.jobs.length; from < top.total + 10 && empty < 2; from += 10) {
      const page = await read(from); if (!page.jobs.length) empty += 1;
      for (const j of page.jobs) seen.set(String(j.jobId ?? j.reqId).toUpperCase(), j);
    }
    const missing = [...seen].filter(([id]) => !ids.has(id)); const extra = [...ids].filter((id) => !seen.has(id));
    console.log(`  search gave ${seen.size} different jobs; ${missing.length} are not in the list; ${extra.length} in the list are not in the search`);
    for (const [id, j] of missing) console.log(`  MISSING ${id} | ${j.title} | ${j.country} | ${j.cityStateCountry ?? j.location} | posted ${j.postedDate} | created ${j.dateCreated} | ${j.jobSeqNo}`);
    console.log(`  EXTRA ${extra.slice(0, 40).join(' ')}`);
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
}
