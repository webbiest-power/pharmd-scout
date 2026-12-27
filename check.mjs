import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting, pageText } from './src/html.ts';
import { checkLink } from './src/verify.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const sources = sourcesOf(loadRegistry()).filter((s) => s.connector === 'sitemap');
const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
const short = (object) => Object.entries(object ?? {}).filter(([k, v]) => v !== null && v !== '' && !/descr|teaser|skill|ml_|qualif|responsib|benefit|image|logo/i.test(k)).map(([k, v]) => `${k}=${JSON.stringify(v)}`).filter((t) => t.length < 170).join(' ');
/** The job data a Phenom page carries for its own scripts. */
const embedded = (html) => { const at = html.indexOf('phApp.ddo'); if (at < 0) return null; const from = html.indexOf('{', at); let depth = 0, inText = false; for (let i = from; i < html.length; i += 1) { const c = html[i]; if (inText) { if (c === '\\') i += 1; else if (c === '"') inText = false; continue; } if (c === '"') inText = true; else if (c === '{') depth += 1; else if (c === '}') { depth -= 1; if (depth === 0) { try { return JSON.parse(html.slice(from, i + 1)); } catch { return null; } } } } return null; };
const wanted = { 'lilly-careers': ['R-116214', 'R-117591', 'R-115693'], 'cvs-careers': ['R1129911', 'R1033773'], 'humana-careers': ['R-428997'], 'cencora-careers': ['R2619655', 'R2620576'], 'cigna-careers': ['26011852', '26014547'] };
const out = new Map();
await Promise.all(sources.map(async (source) => {
  const lines = []; const context = contextOf(source);
  try {
    const { jobs } = await sitemap.list(context); if (/magellan|iqvia|elevance/.test(source.id)) lines.push(jobs.slice(0, 5).map((j) => j.url).join(' ')); const first = await sitemap.search(context, []);
    const recent = jobs.filter((j) => (j.posted.atLeastDaysOld ?? 0) < 30);
    lines.push(`== ${source.id}: ${jobs.length} jobs, ${recent.length} recent, first look ${first.length}`);
    if (source.id === 'uhg-careers' || source.id === 'hcsc-careers') for (const j of jobs.filter((x) => /pharmacist|pharmacy|clinical|medical/i.test(x.url)).slice(0, 0)) lines.push(j.url);
    const picks = wanted[source.id] ? wanted[source.id].map((id) => jobs.find((j) => j.url.includes(id))).filter(Boolean) : [first.find((j) => !/es-mx/.test(j.url)) ?? recent[0]].filter(Boolean);
    for (const job of picks) {
      const { status, text: body } = await context.http.request(job.url);
      const posting = findJobPosting(body); const data = embedded(body)?.jobDetail?.data?.job;
      lines.push(`-- ${job.url} (${status}, ${body.length} chars)`);
      lines.push(`   LD ${short(posting)}`.slice(0, 1500));
      if (data) lines.push(`   DATA ${short(data)}`.slice(0, 2600));
      else { const text = pageText(body).split('\n').map((l) => l.trim()).filter(Boolean); const at = text.findIndex((l) => posting?.title && l === posting.title); lines.push(`   TEXT ${text.slice(Math.max(at, 0), Math.max(at, 0) + 45).join(' / ')}`.slice(0, 1100)); }
      const raw = await sitemap.detail(context, job);
      const link = await checkLink(context, sitemap, { url: job.url, requisitionId: raw.requisitionId, title: raw.title, closesOn: raw.closesOn }).catch((e) => ({ status: 'threw', reason: e.message }));
      lines.push(`   READ id ${raw.requisitionId} | ${raw.title} | ${raw.locations.slice(0, 3).join(' ; ')} | ${raw.countries.join()} | ${raw.workTypeLabel} | ${raw.employmentLabel} | posted ${raw.posted.on} closes ${raw.closesOn} | text ${raw.descriptionHtml.length} | LINK ${JSON.stringify(link).slice(0, 220)}`);
    }
  } catch (e) { lines.push(`== ${source.id} FAILED ${e.message}`); }
  out.set(source.id, lines.join('\n'));
}));
for (const text of out.values()) console.log(text);
const get = async (url) => (await fetch(url, { headers: { 'user-agent': agent } })).text();
{ const map = await get('https://jobs.trinity-health.org/mountcarmel/sitemap.xml'); const locs = [...map.matchAll(/<loc>([^<]+)<\/loc>\s*(?:<lastmod>([^<]*))?/g)]; console.log('TRINITY', locs.length, locs.filter((m) => /job/i.test(m[1])).slice(0, 4).map((m) => `${m[1]} ${m[2]}`).join(' | ')); const url = locs.find((m) => /\/job[s]?\/.+/i.test(m[1]))?.[1]; if (url) { const html = await get(url); console.log('TRINITY', url, short(findJobPosting(html)).slice(0, 900)); } }
{ const map = await get('https://jobs.cardinalhealth.com/jobs-site.xml'); const locs = [...map.matchAll(/<loc>([^<]+)<\/loc>\s*(?:<lastmod>([^<]*))?/g)]; console.log('CARDINAL', locs.length, locs.filter((m) => /pharmacist|clinical/i.test(m[1])).slice(0, 12).map((m) => `${m[1].split('/').slice(-2).join('/')} ${m[2]}`).join(' | ')); }
