// The list that is online now, and each employer's own page for the jobs of the last seven days.
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, findJobPosting, htmlToBlocks, pageText } from './src/html.ts';
import { readJobPage, systemRecord } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const html = await (await fetch('https://webbiest-power.github.io/pharmd-scout/')).text();
const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
console.log(`ONLINE built ${data.builtAt}: ${data.jobs.length} jobs, ${data.status.review.length} unclear, ${JSON.stringify(data.meta.lastScan).slice(0, 300)}`);
const short = (j) => `${j.postedOn} | ${j.employer}${j.brand ? ` (${j.brand})` : ''} | ${j.requisitionId} | ${j.title} | degree ${j.degree.status} | license ${j.license.status} ${j.license.scope} ${(j.license.states ?? []).join('/')} ${j.license.timing} | ${j.remote.scope} ${(j.remote.states ?? []).join('/')} | pay ${j.pay?.text ?? j.pay?.label ?? JSON.stringify(j.pay)} | travel ${j.travel?.text ?? j.travel?.label ?? JSON.stringify(j.travel)} | hours ${(j.hours ?? []).join('; ')} | ${j.url}`;
const jobs = [...data.jobs].sort((a, b) => (b.postedOn ?? '').localeCompare(a.postedOn ?? ''));
for (const j of jobs) console.log('LIVE ' + short(j).slice(0, 900));
for (const r of data.status.review) console.log(`UNCLEAR ${r.postedOn} | ${r.employer} | ${r.title} | ${(r.reasons ?? []).join('; ').slice(0, 200)} | ${r.url}`);
const sources = sourcesOf(loadRegistry());
for (const j of jobs.filter((x) => x.postedOn >= '2026-12-20')) {
  const host = new URL(j.url).host; const source = sources.find((s) => s.hosts.includes(host)) ?? { id: '-', options: {}, hosts: [host] };
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(j.url); const record = systemRecord(page.text); const posting = findJobPosting(page.text);
    let text = ''; try { text = blocksToText(htmlToBlocks(readJobPage({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }, page.text, j.url, null).descriptionHtml)); } catch (e) { text = pageText(page.text); }
    console.log(`PAGE ${j.requisitionId} | ${page.status} ${page.finalUrl} | posted ${posting?.datePosted} / ${record?.posted} | open ${record?.open} | label ${record?.workType} | ${(posting?.title ?? '')}`);
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) if (/pharm|doctor|degree|licens|regist|certif|remote|hybrid|on-?site|in-?person|virtual|home|office|travel|time zone|hours|shift|\bEST\b|\bCST\b|\bPST\b|\bMST\b|\bGMT\b|central|pacific|eastern|salary|compens|\$|resid|location/i.test(line)) console.log(`   ${line.slice(0, 420)}`);
  } catch (e) { console.log(`PAGE ${j.requisitionId} | ${e.message}`); }
}
