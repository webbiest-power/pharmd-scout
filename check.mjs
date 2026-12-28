// Both checks on the list that is online: the answer keys, and each employer's own page for the jobs of the last seven days and for jobs not read by eye yet.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dedupeKey } from './src/identity.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, findJobPosting, htmlToBlocks, pageText } from './src/html.ts';
import { readJobPage, systemRecord } from './src/connectors/sitemap.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const html = await (await fetch(`https://webbiest-power.github.io/pharmd-scout/?at=${Date.now()}`)).text();
const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
console.log(`ONLINE built ${data.builtAt}: ${data.jobs.length} jobs, ${data.jobs.filter((j) => j.postedOn >= '2026-12-20').length} since Dec 20, ${data.status.review.length} unclear, rules ${data.status.review[0]?.result?.version}`);
const packed = gzipSync(JSON.stringify(data)).toString('base64');
for (let at = 0; at < packed.length; at += 2000) console.log(`DATA ${packed.slice(at, at + 2000)}`);
const online = new Set(data.jobs.map((j) => dedupeKey(j.employerId, j.requisitionId, j.url)));
for (const name of ['answer-key-live.json', 'answer-key-week.json']) {
  const key = JSON.parse(readFileSync(`audit/${name}`, 'utf8')); const fit = key.jobs.filter((j) => j.eligible); const found = (j) => online.has(dedupeKey(j.employer, j.requisitionId, j.url)); const hidden = fit.filter((j) => !/pharmacist/i.test(j.title));
  console.log(`KEY ${name} ${JSON.stringify({ reviewed: key.jobs.length, eligible: fit.length, found: fit.filter(found).length, eligibleHiddenTitle: hidden.length, foundHiddenTitle: hidden.filter(found).length, missed: fit.filter((j) => !found(j)).map((j) => j.requisitionId), extra: key.jobs.filter((j) => !j.eligible && found(j)).map((j) => j.requisitionId) })}`);
}
const sources = sourcesOf(loadRegistry()); const seen = new Set(JSON.parse(readFileSync('reviewed.json', 'utf8')));
for (const j of data.jobs.filter((x) => x.postedOn >= '2026-12-20' || !seen.has(x.url))) {
  const host = new URL(j.url).host; const source = sources.find((s) => s.hosts.includes(host)) ?? { id: '-', options: {}, hosts: [host] };
  const http = new PoliteClient({ allowedHosts: [host, 'boards-api.greenhouse.io'], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(j.url); const record = systemRecord(page.text); const posting = findJobPosting(page.text); const whole = pageText(page.text);
    let text = ''; try { text = blocksToText(htmlToBlocks(readJobPage({ source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 }, page.text, j.url, null).descriptionHtml)); } catch { text = whole; }
    let dates = `${posting?.datePosted ?? '-'} / ${record?.posted ?? '-'}`;
    const green = /greenhouse\.io\/(\w+)\/jobs\/(\d+)/.exec(j.url); if (green) { const api = JSON.parse((await http.request(`https://boards-api.greenhouse.io/v1/boards/${green[1]}/jobs/${green[2]}`, { accept: 'application/json' })).text); dates += ` / first published ${api.first_published}, updated ${api.updated_at}`; }
    if (/cardinalhealth/.test(host)) dates += ` / page says ${(/(?:date\s+posted|posted(?:\s+on)?)\W{0,12}[\w/, ]{4,24}/i.exec(whole) ?? ['nothing'])[0]}`;
    console.log(`\nPAGE ${j.requisitionId} | ${j.employer} | ${seen.has(j.url) ? 'recent' : 'NEW'} | ${j.title} | ${j.postedOn} | PharmD ${j.degree.status}${j.degree.unclear ? ' unclear' : ''} | LIC ${j.license.status}/${j.license.scope}/${(j.license.states ?? []).join(',')}/${j.license.timing}${j.license.anotherLater ? '/later' : ''} | WHERE ${j.remote.scope} ${(j.remote.states ?? []).join(',')} | near ${j.remote.officeIfNearby ?? '-'} | visits ${j.remote.onsiteAtTimes ?? '-'} | PAY ${j.pay ? `${j.pay.min}-${j.pay.max}/${j.pay.unit}` : '-'} | TRAVEL ${j.travel?.maxPercent ?? (j.travel ? 'some' : '-')} | HOURS ${j.hours.map((h) => h.text).join(' ; ') || '-'} | ${j.url}`);
    console.log(`  now: ${page.status} ${page.finalUrl === j.url ? 'same address' : page.finalUrl} | dates ${dates} | open ${record?.open ?? '-'} | label ${record?.workType ?? '-'} | title ${posting?.title ?? (whole.includes(j.title) ? 'on the page' : '-')} | apply link ${/apply/i.test(page.text)} | closed notice ${/no longer (?:available|accepting|open)|has been filled|position (?:is )?closed|job (?:has )?expired/i.test(whole)}`);
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) if (/pharm\.?\s?-?ds?\b|pharmacist|doctor(?:ate|al)? |licens|remote|hybrid|on-?site|in-?person|virtual|\bhome\b|\boffice\b(?! (?:suite|365))|travel|time zone|\$\s?\d|reside/i.test(line) && !/equal (?:employment )?opportunit|accommodation|cookies/i.test(line)) console.log(`   ${line.slice(0, 260)}`);
  } catch (e) { console.log(`\nPAGE ${j.requisitionId} | ${j.title} | ${j.url} | ${e.message}`); }
}
