import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, scriptObject } from './src/html.ts';
import { classify } from './src/classify/index.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const registry = loadRegistry(); const names = new Map(registry.employers.map((e) => [e.id, e.name]));
const sources = sourcesOf(registry).filter((s) => s.connector === 'sitemap');
const turns = hostTurns();
const contextOf = (source) => ({ source, http: new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 40000, turns }), today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 });
const wanted = { 'cvs-careers': ['R1129911'], 'lilly-careers': ['R-117426', 'R-112778'], 'ascension-careers': ['46812', '44445', '38822', '33212'], 'icon-careers': ['scientific-lead-medical-communications-immunology'], 'roche-genentech': ['202612-132763'], 'takeda-careers': ['senior-manager-us-medical-ad-promo'], 'abbvie-careers': ['regulatory-affairs-us-advertising-and-promotion-immunology'], 'mckesson-careers': ['business-growth-pharmacist'], 'uhg-careers': ['strategic-account-executive-tpa', 'clinical-pharmacist-patient-care'], 'humana-careers': ['R-440002', 'R-438888'], 'cigna-careers': ['26011852'], 'cencora-careers': ['R2620318', 'R2620955'], 'highmark-careers': ['J292343'], 'hcsc-careers': ['clinical-pharmacist-remote-in'], 'elevance-careers': ['prior-authorization-clinical-pharmacist'], 'danaher-careers': ['R1323340'], 'kaiser-careers': ['prior-authorization-pharmacist'] };
const around = (html, pattern) => { const m = pattern.exec(html); return m ? html.slice(Math.max(0, m.index - 420), m.index + 160).replace(/\s+/g, ' ') : null; };
await Promise.all(Object.entries(wanted).map(async ([id, keys]) => {
  const source = sources.find((s) => s.id === id); const context = contextOf(source); const lines = [];
  try {
    const { jobs } = await sitemap.list(context);
    for (const [index, key] of keys.entries()) {
      const job = jobs.find((j) => j.url.toLowerCase().includes(key.toLowerCase())); if (!job) { lines.push(`${key} not listed`); continue; }
      const { text: html } = await context.http.request(job.url); const raw = await sitemap.detail(context, job);
      const c = await classify({ employer: names.get(source.employerId), title: raw.title, locations: raw.locations, countries: raw.countries, workTypeLabel: raw.workTypeLabel, employmentLabel: raw.employmentLabel, description: blocksToText(htmlToBlocks(raw.descriptionHtml)) });
      lines.push(`-- ${id} ${raw.requisitionId} ${raw.title} ${job.url}`);
      lines.push(`   ${c.decision} ${c.degree.status} ${c.remote.status} ${c.remote.scope} ${c.remote.states.join(' ')} | labels ${JSON.stringify(raw.locations.slice(0, 4))} ${JSON.stringify(raw.workTypeLabel)} | residency ${String(c.remote.residency).slice(0, 200)}`);
      lines.push(`   REMOTE ${c.remote.evidence.map((e) => `[${e.from}] ${e.text}`).join(' ## ').slice(0, 700)}`);
      lines.push(`   WHY ${(c.evidence ?? c.qualification?.evidence ?? []).map((e) => `[${e.proves}] ${e.text}`).join(' ## ').slice(0, 700)}`);
      lines.push(`   LICENSE ${JSON.stringify(c.license)} TRAVEL ${JSON.stringify(c.travel)?.slice(0, 160)} PAY ${JSON.stringify(c.pay)?.slice(0, 200)} REASONS ${c.reasons.join('. ')}`);
      const data = scriptObject(html, 'phApp.ddo')?.jobDetail?.data?.job;
      if (data && index < 2) lines.push(`   PLACE ${Object.entries(data).filter(([k, v]) => v && /loc|city|addr|state|multi|place|apply|status/i.test(k) && !/description|questionnaire/i.test(k)).map(([k, v]) => `${k}=${JSON.stringify(v)}`).filter((t) => t.length < 900).join(' ').slice(0, 2300)}`);
      if (index === 0) lines.push(`   NOTICE ${around(html, /(?:has been filled|no longer (?:available|accepting))/i)}`);
      if (id === 'cvs-careers') lines.push(`   CODES ${[...raw.locations[0].slice(0, 14)].map((ch) => ch.charCodeAt(0)).join(' ')}`);
    }
  } catch (error) { lines.push(`${id} FAILED ${error.message}`); }
  console.log(lines.join('\n'));
}));
