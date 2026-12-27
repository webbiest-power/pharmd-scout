// Every job two employers posted on one day, for reading by eye. No filter, no classifier.
import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, scriptObject } from './src/html.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const DAY = '2026-12-21';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const sources = sourcesOf(loadRegistry()).filter((s) => ['cigna-careers', 'cencora-careers'].includes(s.id)); const turns = hostTurns();
for (const source of sources) {
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, minDelayMs: 900, system: 'phenom', turns });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  const { jobs } = await sitemap.list(context);
  const maybe = jobs.filter((j) => j.locationText.slice(0, 10) >= '2026-12-20');
  let same = 0, failed = 0; const days = {};
  for (const job of maybe) {
    try {
      const page = await http.request(job.url); const data = scriptObject(page.text, 'phApp.ddo')?.jobDetail?.data?.job;
      if (!data) { failed += 1; console.log(`NODATA ${page.status} ${job.url}`); continue; }
      const day = String(data.postedDate ?? '').slice(0, 10); days[day] = (days[day] ?? 0) + 1;
      if (day !== DAY) continue;
      same += 1;
      const text = blocksToText(htmlToBlocks(String(data.description ?? ''))).split('\n').map((l) => l.trim()).filter(Boolean);
      const places = (data.multi_location ?? []).map((m) => m.location ?? m.cityStateCountry ?? '').join(' ; ') || data.location;
      console.log(`JOB ${data.reqId ?? data.jobId} | ${data.title} | ${data.category} | ${data.country} | ${places} | name ${data.locationName} | remote ${[data.remote, data.workplace, data.locationType, data.isRemote].filter((v) => v !== undefined).join('/')} | ${job.url}`);
      for (const line of text) if (/pharm|doctor|degree|licens|certif|remote|hybrid|on-?site|virtual|work from home|work at home|office/i.test(line)) console.log(`   ${line.slice(0, 330)}`);
    } catch (e) { failed += 1; console.log(`ERR ${job.url} ${e.message}`); }
  }
  console.log(`TOTAL ${source.id}: listed ${jobs.length}, opened ${maybe.length}, posted ${DAY}: ${same}, failed ${failed}, days ${JSON.stringify(Object.fromEntries(Object.entries(days).sort()))}`);
}
