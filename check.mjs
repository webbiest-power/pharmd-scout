// Why two sites' job pages came back without job data.
import { PoliteClient, hostTurns } from './src/http.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
for (const url of ['https://careers.cencora.com/us/en/job/R2622001/PRN-Pharmacist', 'https://jobs.thecignagroup.com/us/en/job/26013834/Program-Management-Senior-Advisor-Remote-Express-Scripts-Academic-Detailing-']) {
  const http = new PoliteClient({ allowedHosts: [new URL(url).host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns: hostTurns() });
  const page = await http.request(url);
  console.log(`PAGE ${page.status} ${page.finalUrl} ${page.text.length} | title ${/<title>([^<]*)/.exec(page.text)?.[1]} | ld ${(page.text.match(/ld\+json/g) ?? []).length} | ${[...page.text.matchAll(/<script[^>]*ld\+json[^>]*>/g)].map((m) => m[0]).join(' ')}`);
  const at = page.text.indexOf('ld+json'); console.log(`AROUND ${page.text.slice(Math.max(0, at - 60), at + 300).replace(/\s+/g, ' ')}`);
  const m = /<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/.exec(page.text); if (m) { try { JSON.parse(m[1]); console.log('PARSES'); } catch (e) { console.log(`DOES NOT PARSE ${e.message}`); } }
}
