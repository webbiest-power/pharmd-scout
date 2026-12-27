// Every job these employers' own search finds for "PharmD", judged by the app's rules, for reading by eye.
import { classify } from './src/classify/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks } from './src/html.ts';
import { readJobPage } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns(); const all = sourcesOf(loadRegistry());
const orgs = { 'amgen-careers': ['/en', 87], 'sanofi-careers': ['/en', 2649], 'astrazeneca-careers': ['', 7684], 'mckesson-careers': ['/en', 733], 'baxter-careers': ['/en', 152], 'parexel-careers': ['/en', 877] };
await Promise.all(Object.entries(orgs).map(async ([id, [before, org]]) => {
  const source = all.find((s) => s.id === id); const origin = `https://${source.hosts[0]}`; const out = []; const count = {};
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 3, timeoutMs: 60000, minDelayMs: 1100, turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const links = new Set(); let last = 1;
    for (let p = 1; p <= last && p <= 16; p += 1) { const list = await http.request(`${origin}${before}/search-jobs/PharmD/${org}/1?p=${p}`, { maxBytes: 40_000_000 }); last = Number(/data-total-pages="(\d+)"/.exec(list.text)?.[1] ?? 1); for (const m of list.text.matchAll(/href="([^"]*\/job\/[^"]+)"/g)) links.add(new URL(m[1], origin).href); }
    for (const url of links) {
      const page = await http.request(url).catch(() => null); if (!page) continue; let raw; try { raw = readJobPage(context, page.text, url, null); } catch { count.unread = (count.unread ?? 0) + 1; continue; }
      if (raw.posted.on && raw.posted.on < '2026-11-27') { count.old = (count.old ?? 0) + 1; continue; }
      const description = blocksToText(htmlToBlocks(raw.descriptionHtml));
      const r = await classify({ employer: id, title: raw.title, description, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel }, { semantic: null, ai: null });
      count[r.decision] = (count[r.decision] ?? 0) + 1;
      const abroad = raw.countries.length > 0 && !raw.countries.some((c) => /united states|^us$/i.test(c)); if (abroad) { count.abroad = (count.abroad ?? 0) + 1; continue; }
      const line = description.split('\n').find((l) => /pharm\.?\s?-?d\b|doctor of pharmacy|rph\b|pharmacist/i.test(l)) ?? '';
      out.push(`  ${r.decision.toUpperCase()} | ${raw.posted.on} | ${raw.title.slice(0, 80)} | TYPE ${raw.workTypeLabel} | ${raw.locations.slice(0, 2).join('; ').slice(0, 70)} | degree ${r.degree?.status} | ${r.remote?.status}: ${(r.remote?.reason ?? "").slice(0, 80)} | ${(r.reasons ?? []).join('; ').slice(0, 100)} | ${line.slice(0, 170)} | ${url.split('/job/')[1]}`);
    }
  } catch (e) { out.push(`  ${e.message}`); }
  console.log(`${id} ${JSON.stringify(count)}\n${out.join('\n')}`);
}));
