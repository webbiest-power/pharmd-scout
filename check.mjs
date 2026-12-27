// How do these sites write "remote" on a page? The first results of their own search for the word, and Mayo's lab pages.
import { PoliteClient, hostTurns } from './src/http.ts';
import { htmlToBlocks, pageText } from './src/html.ts';
import { readJobPage } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns(); const all = sourcesOf(loadRegistry());
const orgs = { 'astrazeneca-careers': ['', 7684], 'sanofi-careers': ['/en', 2649], 'amgen-careers': ['/en', 87], 'baxter-careers': ['/en', 152], 'mckesson-careers': ['/en', 733] };
await Promise.all(Object.entries(orgs).map(async ([id, [before, org]]) => {
  const source = all.find((s) => s.id === id); const origin = `https://${source.hosts[0]}`; const out = [];
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const links = [];
    for (const word of ['remote United States', 'medical information remote']) { const list = await http.request(`${origin}${before}/search-jobs/${encodeURIComponent(word)}/${org}/1`, { maxBytes: 40_000_000 }); out.push(`  search ${word}: ${/data-total-results="(\d+)"/.exec(list.text)?.[1]}`); links.push(...[...new Set([...list.text.matchAll(/href="([^"]*\/job\/[^"]+)"/g)].map((m) => new URL(m[1], origin).href))].slice(0, 6)); }
    for (const url of new Set(links)) {
      const page = await http.request(url); let raw; try { raw = readJobPage(context, page.text, url, null); } catch (e) { raw = { title: e.message, workTypeLabel: null, locations: [] }; }
      const near = pageText(page.text).split('\n').map((l) => l.trim()).filter((l) => /\bremote\b|work location type|location type|home[- ]based|\bhybrid\b/i.test(l)).slice(0, 5).map((l) => { const at = l.search(/\bremote\b|work location type|location type|home[- ]based|\bhybrid\b/i); return l.slice(Math.max(0, at - 60), at + 90); });
      out.push(`  ${raw.title.slice(0, 70)} | ${raw.requisitionId} | TYPE ${raw.workTypeLabel} | ${raw.locations.slice(0, 3).join('; ')} | ${near.join(' ~ ')}`);
    }
  } catch (e) { out.push(`  ${e.message}`); }
  console.log(`${id}\n${out.join('\n')}`);
}));
{
  const source = all.find((s) => s.id === 'mayo-careers'); const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  const page = await http.request('https://jobs.mayoclinic.org/job/jacksonville/medical-technologist-ii-mt-microbiology/33647/105017363920');
  const lines = htmlToBlocks(page.text); const at = lines.findIndex((l) => /Job ID/i.test(l.text)); console.log('MAYO ' + lines.slice(Math.max(0, at - 3), at + 26).map((l) => `[${l.kind}] ${l.text.slice(0, 90)}`).join(' || '));
}
