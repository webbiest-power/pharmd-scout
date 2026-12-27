// Does any site print the work type on its pages without the app noticing? Pages whose address says remote, next to others.
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks } from './src/html.ts';
import { readJobPage } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
await Promise.all(sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap').map(async (source) => {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: Math.max(1500, source.minDelayMs ?? 0), turns, system: source.options.system });
  const context = { source: { ...source, options: { ...source.options, pages: undefined } }, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  const out = [];
  try {
    const { jobs } = await connectors.sitemap.list(context);
    const remote = jobs.filter((j) => /remote|work-from-home|virtual/i.test(j.url)).slice(0, 2); const rest = jobs.filter((j) => !/remote|work-from-home|virtual/i.test(j.url)); const other = [rest[3], rest[Math.floor(rest.length / 3)]].filter(Boolean);
    for (const [kind, list] of [['REMOTE', remote], ['OTHER', other]]) for (const job of list) {
      const page = await http.request(job.url); let raw = null; try { raw = readJobPage(context, page.text, job.url, job.requisitionId); } catch (e) { raw = { title: e.message, workTypeLabel: null, locations: [] }; }
      const lines = blocksToText(htmlToBlocks(page.text)).split('\n').map((l) => l.trim()).filter(Boolean);
      const hits = lines.filter((l) => l.length < 90 && /\bremote\b|\bon-?site\b|\bhybrid\b|work(?:place|ing)? (?:type|model|arrangement|setting|location|style|option)|telecommut|\bvirtual\b/i.test(l)).slice(0, 7);
      out.push(`  ${kind} ${raw.title.slice(0, 60)} | app: ${raw.workTypeLabel} | ${raw.locations.slice(0, 2).join('; ')} | printed: ${hits.map((h) => h.slice(0, 80)).join(' ~ ')}`);
    }
  } catch (e) { out.push(`  ${e.message}`); }
  console.log(`${source.id}\n${out.join('\n')}`);
}));
