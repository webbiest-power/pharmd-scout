// Which order leaves nothing out, does the word search read whole descriptions, and how do the other big sites' own searches answer?
import { PoliteClient, hostTurns } from './src/http.ts';
import { sitemap } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const all = sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap');
const client = (source, system) => new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 90000, minDelayMs: 1000, system, turns });
const radancy = (async () => {
  for (const source of all.filter((s) => s.options.placePattern)) {
    const http = client(source);
    try {
      const { jobs } = await sitemap.list({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
      const link = new URL(jobs[0].url); const [org] = link.pathname.split('/').slice(-2); const before = link.pathname.split('/job/')[0]; const said = [];
      for (const word of ['', 'PharmD', 'PharmD%20remote', 'pharmacist%20remote', '%22Doctor%20of%20Pharmacy%22']) {
        const path = word ? `${before}/search-jobs/${word}/${org}/1` : `${before}/search-jobs`;
        const page = await http.request(link.origin + path, { maxBytes: 40_000_000 }).catch((e) => ({ status: e.message.slice(0, 90), text: '' }));
        const total = /data-total-(?:job-)?results="(\d+)"/i.exec(page.text)?.[1]; const per = /data-records-per-page="(\d+)"/i.exec(page.text)?.[1]; const pages = /data-total-pages="(\d+)"/i.exec(page.text)?.[1];
        const found = [...new Set([...page.text.matchAll(/href="([^"]*\/job\/[^"]+)"/g)].map((m) => m[1]))];
        said.push(`${word || 'all'}: ${page.status} total ${total ?? '-'} per ${per ?? '-'} pages ${pages ?? '-'} links ${found.length}`);
        if (word === 'PharmD' && ['walgreens-careers', 'uhg-careers', 'mayo-careers', 'astrazeneca-careers'].includes(source.id)) { const at = page.text.indexOf('id="search-results-list"'); console.log(`HTML ${source.id} ${page.text.slice(at > 0 ? at : 0, (at > 0 ? at : 0) + 1400).replace(/\s+/g, ' ')}`); console.log(`NEXT ${source.id} ${[...page.text.matchAll(/<a[^>]*class="[^"]*(?:next|pagination)[^"]*"[^>]*>/g)].slice(0, 3).map((m) => m[0]).join(' ')}`); }
      }
      console.log(`RADANCY ${source.id} (list ${jobs.length}, org ${org}, before "${before}"): ${said.join(' | ')}`);
    } catch (e) { console.log(`RADANCY ${source.id}: ${e.message}`); }
  }
})();
const ask = async (source, http, more) => {
  const site = new URL(source.options.sitemaps[0]); const [, country, lang] = site.pathname.split('/');
  const json = { lang: `${lang}_${country}`, deviceType: 'desktop', country, pageName: 'search-results', ddoKey: 'refineSearch', sortBy: '', subsearch: '', from: 0, jobs: true, counts: true, all_fields: ['remote', 'country'], size: 500, clearAll: false, jdsource: 'facets', isSliderEnable: false, pageId: 'page20', siteType: 'external', keywords: '', global: true, selected_fields: {}, sort: { order: 'desc', field: 'postedDate' }, locationData: {}, ...more };
  const page = await http.request(`${site.origin}/widgets`, { method: 'POST', json, accept: 'application/json', maxBytes: 80_000_000 });
  let data = null; try { data = JSON.parse(page.text)?.refineSearch; } catch {}
  return { status: page.status, total: data?.totalHits, jobs: data?.data?.jobs ?? [], text: page.text.slice(0, 200) };
};
const everything = async (source, http, sort) => {
  const rows = []; let total = 0;
  for (let from = 0; from < 40_000; from += 500) { const got = await ask(source, http, { from, sort }); total = got.total ?? 0; rows.push(...got.jobs); if (!got.jobs.length || from + 500 >= total) break; }
  return `${total} total, ${rows.length} rows, ${new Set(rows.map((j) => j.jobSeqNo)).size} different`;
};
const pick = (id) => all.find((s) => s.id === id);
for (const field of ['postedDate', 'dateCreated', 'jobSeqNo', 'jobId', 'reqId', 'title']) console.log(`cencora by ${field}: ${await everything(pick('cencora-careers'), client(pick('cencora-careers'), 'phenom'), { order: 'desc', field }).catch((e) => e.message)}`);
for (const id of ['thermo-careers', 'humana-careers', 'cvs-careers']) for (const field of ['dateCreated', 'jobSeqNo']) console.log(`${id} by ${field}: ${await everything(pick(id), client(pick(id), 'phenom'), { order: 'desc', field }).catch((e) => e.message)}`);
for (const [id, words] of [['cencora-careers', ['PharmD', 'Pharm.D.', 'pharmacist', 'pharmacist license']], ['cigna-careers', ['PharmD', 'Pharm.D.', 'Pharm D', '"Pharm.D."', 'RPh', 'Doctor of Pharmacy']]]) for (const keywords of words) {
  const got = await ask(pick(id), client(pick(id), 'phenom'), { keywords, size: 100 }); console.log(`WORD ${id} ${keywords}: ${got.total}; ${got.jobs.slice(0, 30).map((j) => j.reqId).join(' ')}`);
}
const cigna = await ask(pick('cigna-careers'), client(pick('cigna-careers'), 'phenom'), { keywords: 'PharmD', size: 20 }); console.log('FIELDS ' + Object.keys(cigna.jobs[0] ?? {}).join(' '));
await radancy;
