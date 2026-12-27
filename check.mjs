// Do the new printed labels come out right? Pages whose address says remote, pharmacy pages, and a few others.
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { pageText } from './src/html.ts';
import { readJobPage } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const ids = ['caresource-careers', 'amgen-careers', 'bd-careers', 'ochsner-careers', 'mayo-careers', 'walgreens-careers', 'abbvie-careers'];
await Promise.all(sourcesOf(loadRegistry()).filter((s) => ids.includes(s.id)).map(async (source) => {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }; const out = [];
  try {
    const slim = { ...context, source: { ...source, options: { ...source.options, pages: undefined } } };
    let { jobs } = await connectors.sitemap.list(slim); if (source.options.words) jobs = await connectors.sitemap.search(context, ['pharmacist remote', 'PharmD remote']);
    const say = (re, n) => jobs.filter((j) => re.test(j.url)).slice(0, n); const picks = [...say(/remote|work-from-home|must-reside/i, 5), ...say(/pharm/i, 2), ...say(/medical-technologist|lab-tech/i, 2), jobs[5], jobs[Math.floor(jobs.length / 2)], jobs[Math.floor(jobs.length / 3)], jobs[Math.floor(jobs.length / 4)]].filter(Boolean);
    for (const job of new Map(picks.map((j) => [j.url, j])).values()) {
      const page = await http.request(job.url); let raw = null; try { raw = readJobPage(context, page.text, job.url, job.requisitionId); } catch (e) { raw = { title: `ERROR ${e.message}`, workTypeLabel: null, locations: [] }; }
      const near = pageText(page.text).split('\n').filter((l) => /remote|on-?site|hybrid|location type|work from home/i.test(l) && l.length < 130).slice(0, 5).map((l) => l.trim().slice(0, 110));
      out.push(`  ${raw.title.slice(0, 70)} | ${raw.requisitionId} | ${raw.posted?.on} | TYPE ${raw.workTypeLabel} | ${raw.locations.slice(0, 3).join('; ')} | ${raw.employmentLabel} | text ${(raw.descriptionHtml ?? '').length} | ${near.join(' ~ ')}`);
    }
  } catch (e) { out.push(`  ${e.message}`); }
  console.log(`${source.id}\n${out.join('\n')}`);
}));
