// How much can one question to these sites' own search return, and do the answers line up with the site's list?
import { PoliteClient, hostTurns } from './src/http.ts';
import { sitemap } from './src/connectors/sitemap.ts';
import { scriptObject } from './src/html.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const all = sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap');
const DAY30 = '2026-11-27';
for (const source of all.filter((s) => s.options.system === 'phenom')) {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 90000, minDelayMs: 1000, system: 'phenom', turns });
  const site = new URL(source.options.sitemaps[0]); const [, country, lang] = site.pathname.split('/');
  const ask = async (keywords, from, size) => {
    const json = { lang: `${lang}_${country}`, deviceType: 'desktop', country, pageName: 'search-results', ddoKey: 'refineSearch', sortBy: 'Most recent', subsearch: '', from, jobs: true, counts: true, all_fields: ['country'], size, clearAll: false, jdsource: 'facets', isSliderEnable: false, pageId: 'page20', siteType: 'external', keywords, global: true, selected_fields: {}, sort: { order: 'desc', field: 'postedDate' }, locationData: {} };
    const page = await http.request(`${site.origin}/widgets`, { method: 'POST', json, accept: 'application/json', maxBytes: 80_000_000 });
    let data = null; try { data = JSON.parse(page.text)?.refineSearch; } catch {}
    return { status: page.status, total: data?.totalHits, jobs: data?.data?.jobs ?? [], bytes: page.text.length };
  };
  try {
    const { jobs: listed } = await sitemap.list({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
    const ids = new Set(listed.map((j) => (j.requisitionId ?? '').toUpperCase())); const urls = new Set(listed.map((j) => j.url));
    const rows = []; let from = 0; let bytes = 0; let calls = 0; let total = 0;
    for (;;) { const got = await ask('', from, 500); calls += 1; bytes += got.bytes; total = got.total; rows.push(...got.jobs); from += got.jobs.length; const last = String(got.jobs.at(-1)?.postedDate).slice(0, 10); if (!got.jobs.length || from >= got.total || last < DAY30 || calls > 14) break; }
    const recent = rows.filter((j) => String(j.postedDate).slice(0, 10) >= DAY30); const unique = new Map(recent.map((j) => [String(j.jobSeqNo), j]));
    const us = [...unique.values()].filter((j) => /united states|^usa?$/i.test(String(j.country)) || (j.multi_location ?? []).some((l) => /united states/i.test(l)));
    const hit = (field) => [...unique.values()].filter((j) => ids.has(String(j[field] ?? '').toUpperCase())).length;
    const slug = (t) => t.replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-|-$/g, '');
    const same = [...unique.values()].filter((j) => urls.has(`${site.origin}/${country}/${lang}/job/${j.jobId}/${slug(j.title)}`)).length;
    const remote = {}; for (const j of us) { const k = String(j.remote ?? j.workplace ?? j.remoteType ?? j.locationType ?? '-'); remote[k] = (remote[k] ?? 0) + 1; }
    const words = []; for (const w of ['PharmD', '"Doctor of Pharmacy"', 'RPh']) { const got = await ask(w, 0, 100); words.push(`${w} ${got.total}`); }
    console.log(`${source.id}: total ${total}, ${calls} calls, ${Math.round(bytes / 1e5) / 10} MB, first answer ${Math.min(500, rows.length)}; last 30 days ${recent.length} rows, ${unique.size} different, ${us.length} in the U.S.; in the list by jobId ${hit('jobId')}, reqId ${hit('reqId')}; same address ${same}; labels ${JSON.stringify(remote).slice(0, 160)}; ${words.join(', ')}`);
    const out = [...unique.values()].find((j) => !ids.has(String(j.jobId).toUpperCase()));
    if (out) { const url = `${site.origin}/${country}/${lang}/job/${out.jobId}/${slug(out.title)}`; const page = await http.request(url); const job = scriptObject(page.text, 'phApp.ddo')?.jobDetail?.data?.job; console.log(`   not in the list: ${url} -> ${page.status}, ${job ? `${job.reqId} ${job.title}` : 'no job data'}, final ${page.url}`); }
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
}
for (const source of all.filter((s) => s.options.system !== 'phenom')) {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1000, turns });
  try {
    const queue = [...source.options.sitemaps]; const seen = new Set(); const links = []; const isJob = new RegExp(source.options.jobUrlPattern, 'i');
    while (queue.length && seen.size < 60) { const url = queue.shift(); if (seen.has(url)) continue; seen.add(url); const page = await http.request(url, { maxBytes: 60_000_000 }); const locs = [...page.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+)/g)].map((m) => m[1].trim()); if (/<sitemapindex/i.test(page.text)) queue.push(...locs); else links.push(...locs.filter((l) => isJob.test(l))); }
    console.log(`${source.id}: ${links.length} rows, ${new Set(links).size} different`);
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
}
