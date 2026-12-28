// The jobs that the app skipped so far, opened with the new way of reading brand-new pages.
import { all, openDb } from './src/db.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, findJobPosting, htmlToBlocks } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { checkLink } from './src/verify.ts';
import { placeKind } from './src/classify/places.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const PHARM = /pharm\.?\s?-?ds?\b|doctor(?:ate)? (?:of|in) pharmacy|pharmacists?\b|\brph\b|\br\.\s?ph\b|pharmacy (?:degree|license|licensure)/i;
const db = openDb(); const turns = hostTurns();
for (const r of all(db, "SELECT source_id, disposition, COUNT(*) n FROM listings WHERE disposition IN ('gone','failed','deferred') GROUP BY 1, 2 ORDER BY 1")) console.log(`SAVED ${r.source_id} ${r.disposition} ${r.n}`);
const known = new Set(all(db, "SELECT source_id, key FROM listings WHERE disposition IN ('read','old','non_us')").map((r) => `${r.source_id} ${r.key}`));
const total = { listed: 0, skipped: 0, read: 0, noData: 0, pharm: 0, fail: 0, abroad: 0 };
for (const given of sourcesOf(loadRegistry()).filter((s) => s.connector === 'phenom' || s.id === 'csl-careers')) {
  const source = { ...given, hosts: [...given.hosts] };
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: source.minDelayMs ?? 1000, turns, system: source.options.system ?? '' });
  const context = { source, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const { jobs } = await connectors[source.connector].list(context); const since = jobs.filter((j) => (j.posted.on ?? '') >= '2026-12-24'); const missed = jobs.filter((j) => !known.has(`${source.id} ${j.key}`) && ((j.posted.on ?? '9') >= '2026-12-14'));
    const t = { read: 0, noData: 0, pharm: 0, fail: 0, abroad: 0, link: {} };
    for (const j of missed.sort((a, b) => (b.posted.on ?? '').localeCompare(a.posted.on ?? '')).slice(0, 260)) {
      if (placeKind(j.locationText) === 'foreign') { t.abroad += 1; continue; }
      try {
        const page = await http.request(j.url); const raw = connectors[source.connector].fromPage(context, page.text, j); t.read += 1; const bare = !findJobPosting(page.text); if (bare) t.noData += 1;
        const description = blocksToText(htmlToBlocks(raw.descriptionHtml)); const p = { title: raw.title, description, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel };
        if (bare && t.noData <= 2) { const link = await checkLink(context, connectors[source.connector], { requisitionId: raw.requisitionId, title: raw.title, url: j.url, listingKey: j.key }); console.log(`  NEW ${raw.title.slice(0, 60)} | ${raw.requisitionId} | ${raw.posted.on} | ${raw.locations.join('; ').slice(0, 80)} | ${raw.countries.join(',')} | ${raw.workTypeLabel} | ${raw.employmentLabel} | ${description.length} letters | link ${link.state}: ${link.note} | ${j.url}`); }
        if (PHARM.test(`${raw.title}\n${description}`)) { t.pharm += 1; const c = await classify({ employer: source.employerId, ...p }, { semantic: null, ai: null }); if (!/technician|intern\b/i.test(raw.title)) console.log(`  PHARM ${bare ? 'brand-new' : 'unread'} ${source.id} | ${raw.title.slice(0, 80)} | ${raw.posted.on} | ${raw.locations.join('; ').slice(0, 80)} | ${raw.workTypeLabel} | ${c.decision}: ${c.reasons.join(' / ').slice(0, 140)} | ${j.url}`); }
      } catch (e) { t.fail += 1; if (t.fail <= 2) console.log(`  ${source.id}: ${e.message} | ${j.posted.on} | ${j.title.slice(0, 50)} | ${j.url}`); if (e.leaveAlone) break; }
    }
    for (const k of ['read', 'noData', 'pharm', 'fail', 'abroad']) total[k] += t[k]; total.listed += since.length; total.skipped += missed.length;
    console.log(`SITE ${source.id}: ${since.length} posted since Dec 24; not read before ${missed.length}, opened ${t.read}, of which brand-new without search-engine data ${t.noData}, name pharmacy credentials ${t.pharm}, abroad ${t.abroad}, failed ${t.fail}`);
  } catch (e) { console.log(`SITE ${source.id} failed: ${e.message}`); }
}
console.log(`TOTAL ${JSON.stringify(total)}`);
