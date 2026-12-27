import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, pageText, scriptObject } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { checkLink } from './src/verify.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const registry = loadRegistry(); const names = new Map(registry.employers.map((e) => [e.id, e.name]));
const sources = sourcesOf(registry).filter((s) => s.connector === 'sitemap');
const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
const LIMIT = Number(process.env.PAGES ?? 110);
await Promise.all(sources.map(async (source) => {
  const context = contextOf(source); const lines = []; const count = { publish: 0, review: 0, exclude: 0, old: 0, failed: 0, undated: 0 };
  try {
    const { jobs } = await sitemap.list(context); const first = await sitemap.search(context, []);
    const picks = (first.length ? first : jobs).slice(0, LIMIT); const end = Date.now() + 9 * 60_000;
    for (const job of picks) {
      if (Date.now() > end) break;
      try {
        const raw = await sitemap.detail(context, job);
        if (raw.posted.on && raw.posted.on < '2026-11-27') { count.old += 1; continue; }
        if (!raw.posted.on) count.undated += 1;
        const c = await classify({ employer: names.get(source.employerId), title: raw.title, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, description: blocksToText(htmlToBlocks(raw.descriptionHtml)) });
        count[c.decision] += 1;
        const facts = `${raw.requisitionId} | ${raw.title.slice(0, 90)} | ${raw.posted.on} | ${raw.workTypeLabel ?? '-'} | ${raw.locations.slice(0, 2).join(' ; ')}${raw.locations.length > 2 ? ` +${raw.locations.length - 2}` : ''}`;
        const why = `${c.degree.status}/${c.license?.status ?? '-'} ${c.remote.status} ${c.remote.scope} ${c.remote.states.join(' ')}`;
        if (c.decision !== 'exclude') {
          const link = c.decision === 'publish' ? await checkLink(context, sitemap, { url: job.url, requisitionId: raw.requisitionId, title: raw.title, listingKey: job.key }) : null;
          lines.push(`${c.decision === 'publish' ? 'YES' : '???'} ${facts} || ${why} || ${c.reasons.join('. ').slice(0, 240)}${link ? ` || LINK ${link.state}${link.state === 'open' ? '' : ` ${link.note}`}` : ''}`);
        } else if (c.degree.status !== 'Unspecified' || (c.remote.status === 'remote' && /pharm/i.test(raw.title))) lines.push(`no  ${facts} || ${why} || ${c.reasons.join('. ').slice(0, 150)}`);
      } catch (error) { count.failed += 1; if (count.failed < 4) lines.push(`ERR ${job.url.slice(-90)} ${error.message.slice(0, 160)}`); }
    }
    console.log(`== ${source.id}: ${jobs.length} jobs, first look ${first.length}, read ${picks.length}: ${JSON.stringify(count)}\n${lines.join('\n')}`);
  } catch (error) { console.log(`== ${source.id} FAILED ${error.message}`); }
}));
const get = async (url) => (await fetch(url, { headers: { 'user-agent': agent } })).text();
console.log('TRINITY', [...(await get('https://jobs.trinity-health.org/robots.txt')).matchAll(/^\s*(sitemap|disallow|crawl-delay):\s*(\S+)/gim)].map((m) => m[2].replace('https://jobs.trinity-health.org', '')).join(' '));
{ const html = await get('https://jobs.cardinalhealth.com/search/jobdetails/prn-pharmacist-remote/928a656a-62d6-4018-a602-4aeee583d52c'); const lines = pageText(html).split('\n').map((l) => l.trim()).filter(Boolean); console.log('CARDINAL', lines.length, lines.slice(0, 60).join(' / ').slice(-900)); console.log('CARDINAL END', lines.slice(-45).join(' / ').slice(0, 2600)); }
{ const html = await get('https://careers.fortrea.com/us/en/job/265053/Regulatory-strategist'); console.log('FORTREA', pageText(html).split('\n').filter((l) => /no longer|closed|filled|expired|not (?:available|found)/i.test(l)).slice(0, 5).join(' // ').slice(0, 900)); }
