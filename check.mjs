import { readFileSync } from 'node:fs';
import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, pageText, findJobPosting } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const sources = sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap');
const known = ['hand-read', 'hand-read-2', 'hand-read-3'].flatMap((n) => JSON.parse(readFileSync(`audit/${n}.json`, 'utf8')).postings);
const facts = new Map(JSON.parse(readFileSync('audit/facts.json', 'utf8')).facts.map((f) => [`${f.employer}|${f.requisitionId}`, f]));
const names = { JR213616: 'pharmac|clinical', JR216060: 'pharmacist-consultant' };
const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
const out = [];
await Promise.all([...new Set(known.map((k) => k.employer))].map(async (employer) => {
  for (const source of sources.filter((s) => s.employerId === employer)) {
    const context = contextOf(source); const lines = [];
    try {
      const { jobs } = await sitemap.list(context);
      const first = await sitemap.search(context, []);
      lines.push(`== ${source.id}: ${jobs.length} jobs, ${jobs.filter((j) => (j.posted.atLeastDaysOld ?? 0) < 30).length} recent, first look ${first.length}; brands ${['centerwell', 'covermymeds', 'ontada', 'alexion', 'viiv', 'luminare', 'dearborn', 'careallies', 'accredo', 'evernorth', 'express-scripts', 'aetna', 'caremark'].map((b) => [b, jobs.filter((j) => j.url.toLowerCase().includes(b)).length]).filter(([, n]) => n).join(' ')}`);
      for (const k of known.filter((p) => p.employer === employer)) {
        const hits = names[k.requisitionId] ? jobs.filter((j) => new RegExp(names[k.requisitionId], 'i').test(j.url)) : jobs.filter((j) => j.url.toUpperCase().includes(k.requisitionId.toUpperCase()));
        if (hits.length === 0 || (names[k.requisitionId] && k.requisitionId === 'JR213616')) { lines.push(`-- ${k.requisitionId} (${k.expect}): ${hits.length ? hits.slice(0, 6).map((h) => h.url.split('/').at(-3)).join(', ') : 'not in the list'}`); continue; }
        const raw = await sitemap.detail(context, hits[0]);
        const c = await classify({ employer: source.employerName ?? employer, title: raw.title, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, description: blocksToText(htmlToBlocks(raw.descriptionHtml)) });
        const f = facts.get(`${employer}|${k.requisitionId}`);
        const pay = c.pay && `${c.pay.min}-${c.pay.max}/${c.pay.unit}`; const want = f?.pay && `${f.pay.min}-${f.pay.max}/${f.pay.unit}`;
        const good = c.decision === k.expect && (!k.degree || c.degree.status === k.degree);
        const where = f && (c.remote.scope !== f.scope || c.remote.states.join() !== f.states.join()); 
        lines.push(`${good ? 'ok  ' : 'BAD '}${k.requisitionId} want ${k.expect}/${k.degree ?? '-'} got ${c.decision}/${c.degree.status} id ${raw.requisitionId} posted ${raw.posted.on} closes ${raw.closesOn} | label ${raw.workTypeLabel} | loc ${raw.locations.slice(0, 3).join(' ; ')} (${raw.locations.length}) | type ${raw.employmentLabel}${where ? ` | WHERE want ${f.scope} ${f.states.join(' ')} got ${c.remote.scope} ${c.remote.states.join(' ')}` : ''}${f && pay !== want && !(pay == null && want == null) ? ` | PAY want ${want} got ${pay}` : ''}${good ? '' : ` | ${c.reasons?.join('. ').slice(0, 200)}`}`);
      }
    } catch (e) { lines.push(`== ${source.id} FAILED ${e.message}`); }
    out.push(lines.join('\n'));
  }
}));
console.log(out.join('\n'));
// Extra looks: Elevance job number, Labcorp dates, Cardinal page, Trinity lists.
const get = async (url) => (await fetch(url, { headers: { 'user-agent': agent } })).text();
{ const context = contextOf(sources.find((s) => s.id === 'elevance-careers')); const { jobs } = await sitemap.list(context); const j = jobs.find((x) => /pharmacist-consultant/i.test(x.url)) ?? jobs[0]; const html = await get(j.url); const text = pageText(html);
  console.log('ELEVANCE', j.url, '| JR in page:', [...new Set(html.match(/JR\d{5,}/g) ?? [])].slice(0, 5).join(' '), '| ld', JSON.stringify({ ...findJobPosting(html), description: undefined }).slice(0, 700)); console.log(text.split('\n').filter(Boolean).slice(0, 40).join(' / ').slice(0, 900)); }
{ const context = contextOf(sources.find((s) => s.id === 'labcorp-careers')); const { jobs } = await sitemap.list(context); for (const j of [jobs[0], jobs[200], jobs[600], jobs[1200]]) { const d = findJobPosting(await get(j.url)); console.log('LABCORP', j.url.slice(-60), d?.datePosted, d?.identifier?.value ?? d?.identifier); await new Promise((r) => setTimeout(r, 1000)); } }
{ const map = await get('https://jobs.cardinalhealth.com/sitemap.xml'); console.log('CARDINAL', map.slice(0, 500).replace(/\s+/g, ' ')); const url = 'https://jobs.cardinalhealth.com/search/jobdetails/pharmacy-technician/c92ca0f6-60d3-449b-919f-06468371266c'; const html = await get(url); const lines = pageText(html).split('\n').map((l) => l.trim()).filter(Boolean); console.log('CARDINAL', lines.slice(0, 90).join(' / ').slice(0, 3000)); console.log('CARDINAL apply', [...html.matchAll(/href="([^"]*(?:apply|workday)[^"]*)"/gi)].map((m) => m[1]).slice(0, 5).join(' ')); }
console.log('TRINITY', [...(await get('https://jobs.trinity-health.org/robots.txt')).matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]).join(' '));
