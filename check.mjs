// How many jobs of any kind employers posted on each of the last days, and which of them mention a pharmacist or a PharmD.
// The app's own rules are only printed next to each find. They never decide what is listed here.
import { all, openDb } from './src/db.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { connectors } from './src/connectors/index.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { placeKind } from './src/classify/places.ts';
import { isEmployerHost } from './src/registry.ts';
const part = process.env.PART; const SINCE = '2026-12-29'; const TODAY = '2026-12-30';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const PHARM = /pharm\.?\s?-?ds?\b|doctor(?:ate)? (?:of|in) pharmacy|pharmacists?\b|\brph\b|\br\.\s?ph\b|pharmacy (?:degree|license|licensure)/i;
const db = openDb(); const { loadSemanticMatcher } = await import('./src/classify/semantic.ts'); const semantic = await loadSemanticMatcher();
const names = Object.fromEntries(all(db, 'SELECT id, name FROM employers').map((r) => [r.id, r.name]));
const show = async (where, employer, p) => {
  const text = `${p.title}\n${p.description}`;
  const result = await classify({ employer, title: p.title, description: p.description, locations: p.locations, countries: p.countries, workTypeLabel: p.workTypeLabel, employmentLabel: p.employmentLabel }, { semantic, ai: null });
  console.log(`\nFIND ${where} | ${employer} | ${p.title} | posted ${p.postedOn} | ${p.locations.join('; ').slice(0, 120)} | label ${p.workTypeLabel ?? '-'} | app says ${result.decision}: ${result.reasons.join(' / ').slice(0, 200)} | ${p.url}`);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const l of lines.filter((l) => PHARM.test(l)).slice(0, 4)) { const at = l.search(PHARM); console.log(`   rx: ${l.slice(Math.max(0, at - 90), at + 110)}`); }
  for (const l of lines.filter((l) => /remote|hybrid|telecommut|work (?:from|at) home|on-?site|virtual/i.test(l)).slice(0, 4)) { const at = l.search(/remote|hybrid|telecommut|work (?:from|at) home|on-?site|virtual/i); console.log(`   where: ${l.slice(Math.max(0, at - 80), at + 120)}`); }
};
if (part === 'saved') {
  const last = all(db, 'SELECT MAX(last_seen_at) AS at FROM postings')[0].at; console.log(`SAVED data up to ${last}`);
  for (const r of all(db, "SELECT posted_on, COUNT(*) AS n, SUM(CASE WHEN closed_at IS NULL THEN 1 ELSE 0 END) AS open FROM postings WHERE posted_on >= '2026-12-14' GROUP BY 1 ORDER BY 1")) console.log(`DAY ${r.posted_on} ${r.n} jobs read, ${r.open} still open`);
  for (const r of all(db, "SELECT employer_id, SUM(posted_on='2026-12-21') a, SUM(posted_on='2026-12-22') b, SUM(posted_on='2026-12-23') c, SUM(posted_on='2026-12-24') d, SUM(posted_on='2026-12-25') e, SUM(posted_on='2026-12-26') f, SUM(posted_on='2026-12-27') g, SUM(posted_on='2026-12-28') h, SUM(posted_on IS NULL) u, COUNT(*) n, MAX(posted_on) m FROM postings GROUP BY 1 ORDER BY 1")) console.log(`EMPLOYER ${names[r.employer_id]} | 21:${r.a} 22:${r.b} 23:${r.c} 24:${r.d} 25:${r.e} 26:${r.f} 27:${r.g} 28:${r.h} | no date ${r.u} | all ${r.n} | newest ${r.m}`);
  for (const r of all(db, "SELECT c.decision, COUNT(*) n FROM postings p JOIN classifications c ON c.posting_id=p.id WHERE p.posted_on IS NULL GROUP BY 1")) console.log(`NO DATE ${r.decision} ${r.n}`);
  const byDay = {};
  for (const r of all(db, "SELECT p.posted_on, p.title, p.description, c.decision, p.employer_id FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id WHERE p.posted_on >= '2026-12-14'")) {
    const d = (byDay[r.posted_on] ??= { read: 0, pharm: 0, remoteWords: 0, both: 0, publish: 0, review: 0 }); d.read += 1; const t = `${r.title}\n${r.description}`; const rx = PHARM.test(t); const rem = /\bremote(?:ly)?\b|work (?:from|at) home|telecommut|virtual/i.test(t);
    if (rx) d.pharm += 1; if (rem) d.remoteWords += 1; if (rx && rem) d.both += 1; if (r.decision === 'publish') d.publish += 1; if (r.decision === 'review') d.review += 1;
  }
  for (const [day, d] of Object.entries(byDay).sort()) console.log(`WEEK ${day} ${JSON.stringify(d)}`);
  let n = 0;
  for (const r of all(db, 'SELECT * FROM postings WHERE posted_on >= ? ORDER BY posted_on DESC, employer_id', SINCE)) {
    if (!PHARM.test(`${r.title}\n${r.description}`)) continue; n += 1;
    await show('saved', names[r.employer_id], { title: r.title, description: r.description, locations: JSON.parse(r.locations), countries: JSON.parse(r.countries), workTypeLabel: r.work_type_label, employmentLabel: r.employment_label, postedOn: r.posted_on, url: r.url });
  }
  console.log(`SAVED finds ${n}`);
} else {
  const turns = hostTurns(); const sources = sourcesOf(loadRegistry()).filter((s) => s.enabled && !['workday', 'smartrecruiters'].includes(s.connector) && (part === 'phenom') === (s.connector === 'phenom'));
  const known = new Set(all(db, "SELECT source_id, key FROM listings WHERE disposition IN ('read','old','non_us','gone')").map((r) => `${r.source_id} ${r.key}`));
  const started = Date.now(); const MINUTES = 38;
  const work = async (given) => {
    const source = { ...given, hosts: [...given.hosts] }; const name = names[source.employerId] ?? source.employerId;
    const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: source.minDelayMs ?? 1000, turns, system: source.options.system ?? '' });
    const context = { source, http, today: TODAY, timeZone: 'America/New_York', windowDays: 30, allowLink: (url) => { const { host } = new URL(url); if (isEmployerHost(host) && !source.hosts.includes(host)) source.hosts.push(host); } };
    try {
      const outcome = await connectors[source.connector].list(context);
      const dated = outcome.jobs.filter((j) => j.posted.on); const byDay = {}; for (const j of dated) if (j.posted.on >= '2026-12-21') byDay[j.posted.on.slice(5)] = (byDay[j.posted.on.slice(5)] ?? 0) + 1;
      const fresh = outcome.jobs.filter((j) => !known.has(`${source.id} ${j.key}`) && (!j.posted.on || j.posted.on >= SINCE) && (j.posted.atLeastDaysOld ?? 0) < 5);
      console.log(`LIST ${source.id} | ${name} | ${outcome.jobs.length} jobs, site says ${outcome.reportedTotal}, complete ${outcome.complete} | by day ${JSON.stringify(Object.fromEntries(Object.entries(byDay).sort()))} | not read by the app yet ${fresh.length}`);
      const turn = (j) => (/remote|virtual|home|nationwide|telework/i.test(`${j.title} ${j.locationText} ${j.url}`) ? 0 : 1);
      let read = 0, abroad = 0, recent = 0, finds = 0, failed = 0, left = 0;
      for (const j of fresh.sort((a, b) => turn(a) - turn(b))) {
        if (placeKind(j.locationText) === 'foreign') { abroad += 1; continue; }
        if (Date.now() - started > MINUTES * 60000 || read >= 700) { left += 1; continue; }
        try {
          const raw = await connectors[source.connector].detail(context, j); read += 1; const postedOn = raw.posted.on ?? j.posted.on;
          if (postedOn && postedOn < SINCE) continue; recent += 1;
          const p = { title: raw.title || j.title, description: blocksToText(htmlToBlocks(raw.descriptionHtml)), locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, postedOn, url: raw.url };
          if (PHARM.test(`${p.title}\n${p.description}`)) { finds += 1; await show('fresh', name, p); }
        } catch (e) { failed += 1; if (failed <= 2) console.log(`   ${source.id}: ${e.message}`); if (e.leaveAlone) break; }
      }
      if (fresh.length) console.log(`FRESH ${source.id} | opened ${read}, posted since Dec 28 ${recent}, mention pharmacy credentials ${finds}, abroad ${abroad}, failed ${failed}, not opened ${left}`);
    } catch (e) { console.log(`LIST ${source.id} | ${name} | failed: ${e.message}`); }
  };
  if (part === 'phenom') {
    // Newest first at the sites the app has not read in full.
    const waiting = ['cvs', 'ascension', 'ssm', 'trinity', 'corewell', 'thermo', 'abbott'];
    for (const s of sources.sort((a, b) => Number(waiting.some((w) => b.id.includes(w))) - Number(waiting.some((w) => a.id.includes(w))))) await work(s);
  } else { const queue = [...sources]; await Promise.all(Array.from({ length: 8 }, async () => { for (let s = queue.shift(); s; s = queue.shift()) await work(s); })); }
}
// What the new rule for GitHub's odd start times would say now.
const { shouldSearch } = await import('./src/worker.ts');
for (const s of all(db, "SELECT id, started_at, finished_at, status FROM scans ORDER BY id DESC LIMIT 5")) console.log(`SCAN ${JSON.stringify(s)}`);
for (const at of ['2026-12-30T10:00:00Z', '2026-12-30T12:10:00Z', '2026-12-30T12:20:00Z', new Date().toISOString()]) console.log(`DUE ${at} ${shouldSearch(db, new Date(at))}`);
