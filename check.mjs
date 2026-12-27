import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, pageText } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { checkLink } from './src/verify.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const registry = loadRegistry(); const names = new Map(registry.employers.map((e) => [e.id, e.name]));
const sources = sourcesOf(registry).filter((s) => s.connector === 'sitemap');
const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
const LIMIT = Number(process.env.PAGES ?? 150);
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
        const text = blocksToText(htmlToBlocks(raw.descriptionHtml));
        const c = await classify({ employer: names.get(source.employerId), title: raw.title, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, description: text });
        count[c.decision] += 1;
        const facts = `${raw.requisitionId} | ${raw.title.slice(0, 80)} | ${raw.posted.on} | ${raw.workTypeLabel ?? '-'} | ${raw.locations.slice(0, 2).join(' ; ')}${raw.locations.length > 2 ? ` +${raw.locations.length - 2}` : ''}`;
        const why = `${c.degree.status}/${c.license?.status ?? '-'} ${c.remote.status} ${c.remote.scope} ${c.remote.states.join(' ')}`;
        if (c.decision !== 'exclude') {
          const link = c.decision === 'publish' ? await checkLink(context, sitemap, { url: job.url, requisitionId: raw.requisitionId, title: raw.title, listingKey: job.key }) : null;
          lines.push(`${c.decision === 'publish' ? 'YES' : '???'} ${facts} || ${why} || ${c.reasons.join('. ').slice(0, 200)}${link ? ` || LINK ${link.state}${link.state === 'open' ? '' : ` ${link.note}`}` : ''}`);
          lines.push(`    remote: ${c.evidence.remote.map((e) => `[${e.from.slice(0, 5)}] ${e.text}`).join(' ## ').slice(0, 330)} || job: ${c.evidence.qualification.map((e) => `[${e.proves}] ${e.text}`).join(' ## ').slice(0, 420)} || live: ${String(c.remote.residency ?? '-').slice(0, 130)} || travel: ${c.travel?.text ?? '-'} || pay: ${c.pay ? `${c.pay.min}-${c.pay.max}/${c.pay.unit}` : '-'} || ${c.employment.join(', ')}`);
        } else if (/remote is|not an option|office or hybrid/i.test(c.reasons.join()) || (c.degree.status !== 'Unspecified' && /remote|home|virtual/i.test(raw.title + raw.locations.join() + raw.workTypeLabel))) lines.push(`no  ${facts} || ${why} || ${c.reasons.join('. ').slice(0, 150)}`);
        if (/JR165879/.test(raw.requisitionId)) lines.push(`    LINE ${text.split('\n').filter((l) => /New York|travel/i.test(l)).join(' // ').slice(0, 900)}`);
        if (/J292343/.test(raw.requisitionId)) { const all = text.split('\n'); const at = all.findIndex((l) => /travel req/i.test(l)); lines.push(`    LINE ${all.slice(at, at + 4).join(' // ')}`); }
      } catch (error) { count.failed += 1; if (count.failed < 4) lines.push(`ERR ${job.url.slice(-90)} ${error.message.slice(0, 160)}`); }
    }
    console.log(`== ${source.id}: ${jobs.length} jobs, first look ${first.length}, read ${picks.length}: ${JSON.stringify(count)}\n${lines.join('\n')}`);
  } catch (error) { console.log(`== ${source.id} FAILED ${error.message}`); }
}));
const get = async (url) => (await fetch(url, { headers: { 'user-agent': agent } })).text();
for (const m of (await get('https://jobs.trinity-health.org/robots.txt')).matchAll(/^\s*sitemap:\s*(\S+)/gim)) console.log('TRINITY', m[1]);
{ const lines = pageText(await get('https://jobs.cardinalhealth.com/search/jobdetails/prn-pharmacist-remote/928a656a-62d6-4018-a602-4aeee583d52c')).split('\n').map((l) => l.trim()).filter(Boolean); lines.slice(30).forEach((l, i) => console.log('CARDINAL', i + 30, l.slice(0, 150))); }
