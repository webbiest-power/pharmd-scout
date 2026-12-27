// The new reader on every Phenom site, and the three lists that stop at 500.
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { placeKind } from './src/classify/places.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns(); const all = sourcesOf(loadRegistry());
const LOOK_FOR = ['PharmD remote', 'Doctor of Pharmacy remote', 'pharmacist remote', 'PharmD', 'Pharm.D.', 'RPh', 'pharmacist'];
const look = async (source) => {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 3, timeoutMs: 90000, minDelayMs: 1000, system: source.options.system, turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }; const connector = connectors[source.connector];
  try {
    const list = await connector.list(context); const calls = http.requestCount;
    const recent = list.jobs.filter((j) => (j.posted.on ?? '2026-12-27') >= '2026-11-27'); const here = recent.filter((j) => placeKind(j.locationText) !== 'foreign');
    const first = await connector.search(context, LOOK_FOR);
    console.log(`${source.id}: site says ${list.reportedTotal}, listed ${list.jobs.length}, complete ${list.complete}, ${calls} requests; last 30 days ${recent.length}, to open ${here.length}; first look ${first.length} (${http.requestCount - calls} requests). ${list.note}`);
    const tries = source.options.addressHas ? [first[0], here.at(-1)] : [first[0]];
    for (const job of tries.filter(Boolean)) { const raw = await connector.detail(context, job).catch((e) => ({ title: `ERROR ${e.message}` })); console.log(`   ${job.url} | list: ${job.title.slice(0, 60)}, ${job.posted.on}, ${job.locationText.slice(0, 70)} | page: ${raw.requisitionId}, ${raw.title.slice(0, 60)}, ${raw.posted?.on}, ${raw.workTypeLabel}, ${(raw.locations ?? []).slice(0, 3).join('; ')}`); }
    if (source.connector === 'sitemap') console.log('   ' + first.slice(0, 25).map((j) => j.url.split('/job/')[1]).join(' '));
  } catch (e) { console.log(`${source.id}: ${e.message}`); }
};
await Promise.all([
  (async () => { for (const s of all.filter((x) => x.connector === 'phenom')) await look(s); })(),
  ...['walgreens-careers', 'astrazeneca-careers', 'mayo-careers'].map((id) => look(all.find((s) => s.id === id))),
]);
