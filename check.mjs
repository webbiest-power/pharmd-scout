// What the fixed list shows that the list before did not, and the pages of every new or changed job.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, findJobPosting, htmlToBlocks, pageText } from './src/html.ts';
import { readJobPage, systemRecord } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const html = await (await fetch(`https://webbiest-power.github.io/pharmd-scout/?at=${Date.now()}`)).text();
const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]); const before = JSON.parse(readFileSync('before.json', 'utf8'));
console.log(`ONLINE built ${data.builtAt}: ${data.jobs.length} jobs, ${data.jobs.filter((j) => j.postedOn >= '2026-12-23').length} last 7 days, ${data.jobs.filter((j) => j.postedOn >= '2026-12-28').length} since Dec 28, ${data.status.review.length} unclear, rules ${data.status.review[0]?.result?.version}, newest ${data.meta.newestOn}`);
console.log(`READ ${JSON.stringify(Object.fromEntries(Object.entries(data.meta.readByDay ?? {}).slice(-12)))}`);
const packed = gzipSync(JSON.stringify(data)).toString('base64'); for (let at = 0; at < packed.length; at += 2000) console.log(`DATA ${packed.slice(at, at + 2000)}`);
for (const x of data.status.sources) if (x.enabled && x.last_status !== 'complete' && !['failed', 'blocked'].includes(x.last_status)) console.log(`PARTLY ${x.employer} | ${x.id} | ${x.last_status} | listed ${x.listed} of ${x.reported_total} | fetched ${x.details_fetched} reused ${x.details_reused} failed ${x.details_failed} deferred ${x.details_deferred} | ${x.last_error ?? ''} | ${x.last_success_at}`);
console.log(`SCAN ${JSON.stringify({ ...data.meta.lastScan, failed: data.meta.lastScan.failed.length })} unclear by day ${JSON.stringify(data.meta.unclearByDay ?? {})}`);
const now = new Map(data.jobs.map((j) => [j.url, j]));
for (const [url, j] of Object.entries(before.jobs)) if (!now.has(url)) console.log(`GONE ${j.employer} | ${j.title} | ${j.postedOn} | ${url}`);
const look = [];
for (const j of data.jobs) { const old = before.jobs[j.url]; if (!old) { look.push(['NEW', j]); continue; } const changes = ['postedOn', 'title', 'degree', 'license', 'remote', 'pay', 'closesOn', 'travel'].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(j[k])); if (changes.length) { console.log(`CHANGED ${j.employer} | ${j.title} | ${changes.map((k) => `${k}: ${JSON.stringify(old[k])} -> ${JSON.stringify(j[k])}`).join(' ; ').slice(0, 600)} | ${j.url}`); if (changes.some((k) => k !== 'postedOn')) look.push(['CHANGED', j]); } }
for (const r of data.status.review) if (!before.review.includes(r.url)) console.log(`UNCLEAR ${r.employer} | ${r.title} | ${r.posted_on} | ${r.result.reasons.join(' / ')} | ${r.url}`);
const sources = sourcesOf(loadRegistry());
for (const [kind, j] of look) {
  const host = new URL(j.url).host; const source = sources.find((s) => s.hosts.includes(host)) ?? { id: '-', options: {}, hosts: [host] };
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(j.url); const record = systemRecord(page.text); const posting = findJobPosting(page.text); const whole = pageText(page.text);
    let text = ''; try { text = blocksToText(htmlToBlocks(readJobPage({ source, http, today: '2026-12-30', timeZone: 'America/New_York', windowDays: 30 }, page.text, j.url, null).descriptionHtml)); } catch { text = whole; }
    console.log(`\nPAGE ${kind} ${j.requisitionId} | ${j.employer} | ${j.title} | ${j.postedOn} | first seen ${j.firstSeenAt} | PharmD ${j.degree.status} | LIC ${j.license.status}/${j.license.scope}/${(j.license.states ?? []).join(',')} | WHERE ${j.remote.scope} ${(j.remote.states ?? []).join(',')} | near ${j.remote.officeIfNearby ?? '-'} | visits ${j.remote.onsiteAtTimes ?? '-'} | PAY ${j.pay ? `${j.pay.min}-${j.pay.max}/${j.pay.unit}` : '-'} | TRAVEL ${j.travel?.maxPercent ?? (j.travel ? 'some' : '-')} | HOURS ${j.hours.map((h) => h.text).join(' ; ') || '-'} | closes ${j.closesOn ?? '-'} | ${j.locations.join('; ').slice(0, 200)} | ${j.url}`);
    console.log(`  now: ${page.status} | dates ${posting?.datePosted ?? 'no data yet'} / ${record?.posted ?? '-'} | open ${record?.open ?? '-'} | label ${record?.workType ?? '-'}`);
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) if (/pharm\.?\s?-?ds?\b|pharmacist|doctor(?:ate|al)? |licens|remote|hybrid|on-?site|in-?person|virtual|\bhome\b|\boffice\b(?! (?:suite|365))|travel|time zone|\$\s?\d|reside/i.test(line) && !/equal (?:employment )?opportunit|accommodation|cookies/i.test(line)) console.log(`   ${line.slice(0, 240)}`);
  } catch (e) { console.log(`\nPAGE ${kind} ${j.requisitionId} | ${j.title} | ${j.url} | ${e.message}`); }
}
