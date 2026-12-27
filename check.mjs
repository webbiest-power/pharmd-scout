// The three lists that stop at 500, read with the fixed addresses.
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const all = sourcesOf(loadRegistry());
const LOOK_FOR = ['PharmD remote', 'Doctor of Pharmacy remote', 'pharmacist remote', 'PharmD', 'Pharm.D.', 'RPh', 'pharmacist'];
await Promise.all(['walgreens-careers', 'astrazeneca-careers', 'mayo-careers'].map(async (id) => {
  const source = all.find((s) => s.id === id); const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 3, timeoutMs: 90000, minDelayMs: 1000, turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const list = await connectors.sitemap.list(context); const calls = http.requestCount; const before = list.jobs.length;
    const first = await connectors.sitemap.search(context, LOOK_FOR);
    console.log(`${id}: listed ${before}, complete ${list.complete}, ${calls} requests; with the word search ${list.jobs.length} (${http.requestCount - calls} requests); first look ${first.length}. ${list.note}`);
    console.log('   ' + first.slice(0, 70).map((j) => j.url.split('/job/')[1].split('/').slice(0, 2).join('/')).join(' '));
  } catch (e) { console.log(`${id}: ${e.message}`); }
}));
