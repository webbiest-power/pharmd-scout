// How do the pages after the first one look on the two sites whose published list stops at 500?
import { PoliteClient, hostTurns } from './src/http.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
for (const host of ['careers.astrazeneca.com', 'jobs.mayoclinic.org']) {
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1000, turns });
  console.log(host, 'ROBOTS', (await http.request(`https://${host}/robots.txt`)).text.replace(/\r?\n/g, ' / ').slice(0, 900));
  for (const path of ['/search-jobs', '/search-jobs&p=2', '/search-jobs?p=2', '/search-jobs/&p=2']) {
    const page = await http.request(`https://${host}${path}`, { maxBytes: 40_000_000 }).catch((e) => ({ status: e.message, text: '', finalUrl: '' }));
    const tag = /<section[^>]*id="search-results"[^>]*>/i.exec(page.text)?.[0] ?? ''; const links = [...new Set([...page.text.matchAll(/href="([^"]*\/job\/[^"]+)"/g)].map((m) => m[1]))];
    console.log(`${path}: ${page.status} ${page.finalUrl} ${tag.slice(0, 700)} | ${links.length} links, first ${links[0]} | next ${[...page.text.matchAll(/<a[^>]*class="[^"]*next[^"]*"[^>]*>/g)].map((m) => m[0]).join(' ').slice(0, 300)}`);
  }
}
