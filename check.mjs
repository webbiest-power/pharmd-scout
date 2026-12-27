import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, scriptObject } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { checkLink } from './src/verify.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const registry = loadRegistry(); const names = new Map(registry.employers.map((e) => [e.id, e.name]));
const added = 'boehringer jazz thermo'.split(' ');
const sources = sourcesOf(registry).filter((s) => added.includes(s.employerId)); const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, minDelayMs: source.minDelayMs, system: source.options.system, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
await Promise.all(sources.map(async (source) => {
  const context = contextOf(source); const lines = []; const count = { publish: 0, review: 0, exclude: 0, old: 0, failed: 0 }; const phenom = source.options.system === 'phenom';
  try {
    const { jobs } = await sitemap.list(context); const first = await sitemap.search(context, []);
    for (const job of jobs.filter((j) => /remote|virtual/i.test(j.url)).slice(0, 25)) {
      try {
        const raw = await sitemap.detail(context, job);
        if (raw.posted.on && raw.posted.on < '2026-11-27') { count.old += 1; continue; }
        const c = await classify({ employer: names.get(source.employerId), title: raw.title, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, description: blocksToText(htmlToBlocks(raw.descriptionHtml)) });
        count[c.decision] += 1; const text = blocksToText(htmlToBlocks(raw.descriptionHtml)); lines.push(`-- ${c.decision} ${raw.requisitionId} ${raw.title.slice(0, 90)} | ${raw.posted.on} | ${raw.locations.join(' ; ').slice(0, 80)} | ${c.degree.status}/${c.license.status} | ${c.remote.status} ${c.remote.scope} | ${c.reasons.join('. ').slice(0, 160)}`); lines.push('     DEGREE ' + text.split('\n').filter((l) => /pharm\.? ?d|doctor|ph\.? ?d|master|advanced degree|bachelor/i.test(l)).map((l) => l.slice(0, 170)).slice(0, 3).join(' // ')); lines.push('     REMOTE ' + text.split('\n').filter((l) => /remote|hybrid|on-?site|office|field/i.test(l)).map((l) => l.slice(0, 190)).slice(0, 3).join(' // '));
        if (c.decision !== 'exclude') { const link = c.decision === 'publish' ? await checkLink(context, sitemap, { url: job.url, requisitionId: raw.requisitionId, title: raw.title, listingKey: job.key }) : null; lines.push(`${c.decision === 'publish' ? 'YES' : '???'} ${raw.requisitionId} | ${raw.title.slice(0, 90)} | ${raw.posted.on} | ${raw.workTypeLabel ?? '-'} | ${raw.locations.slice(0, 2).join(' ; ')} || ${c.degree.status}/${c.license.status} ${c.remote.scope} ${c.remote.states.join(' ')} || ${c.reasons.join('. ').slice(0, 160)} || ${c.evidence.remote.map((e) => `[${e.from.slice(0, 5)}] ${e.text}`).join(' ## ').slice(0, 260)} || ${c.evidence.qualification.map((e) => e.text).join(' ## ').slice(0, 260)} ${link ? `|| LINK ${link.state} ${link.state === 'open' ? '' : link.note}` : ''}`); }
        if (count.publish + count.review + count.exclude < 5) lines.push(`    SAMPLE ${raw.requisitionId} ${raw.title.slice(0, 60)} | ${raw.posted.on} | ${raw.workTypeLabel} | ${raw.locations.slice(0, 2).join(' ; ')} | ${raw.countries.join()} | text ${raw.descriptionHtml.length}`);
      } catch (e) { count.failed += 1; if (count.failed < 3) lines.push(`ERR ${e.message.slice(0, 140)}`); }
    }
    console.log(`== ${source.id}: ${jobs.length} jobs, recent ${jobs.filter((j) => (j.posted.atLeastDaysOld ?? 0) < 30).length}, first look ${first.length}: ${JSON.stringify(count)}\n${lines.join('\n')}`);
  } catch (e) { console.log(`== ${source.id} FAILED ${e.message}`); }
}));
