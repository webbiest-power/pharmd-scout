import { sitemap } from './src/connectors/sitemap.ts';
import { PoliteClient } from './src/http.ts';
import { findJobPosting, htmlToBlocks, pageText } from './src/html.ts';
const agent = 'PharmDScout/0.1 (+https://github.com/webbiest-power/pharmd-scout)';
const P = ['/us/en/job/[^/]+/', '/job/([^/]+)/'];
const R = ['/job/[^/]+/[^/]+/\\d+/\\d+', '/(\\d+)/?$'];
const sites = [
  ['cvs', ['https://jobs.cvshealth.com/us/en/sitemap_index.xml'], ...P],
  ['cigna', ['https://jobs.thecignagroup.com/us/en/sitemap.xml'], ...P],
  ['humana', ['https://careers.humana.com/us/en/sitemap_index.xml'], ...P],
  ['cencora', ['https://careers.cencora.com/us/en/sitemap_index.xml'], ...P],
  ['lilly', ['https://careers.lilly.com/us/en/sitemap_index.xml'], ...P],
  ['merck', ['https://jobs.merck.com/us/en/sitemap.xml'], ...P],
  ['genentech', ['https://careers.gene.com/us/en/sitemap.xml'], ...P],
  ['fortrea', ['https://careers.fortrea.com/us/en/sitemap.xml'], ...P],
  ['abbott', ['https://www.jobs.abbott/us/en/sitemap_index.xml'], ...P],
  ['ascension', ['https://jobs.ascension.org/us/en/sitemap_index.xml'], ...P],
  ['roche', ['https://careers.roche.com/global/en/sitemap_index.xml'], '/global/en/job/[^/]+/', '/job/([^/]+)/'],
  ['danaher', ['https://jobs.danaher.com/global/en/sitemap_index.xml'], '/global/en/job/[^/]+/', '/job/([^/]+)/'],
  ['centene', ['https://jobs.centene.com/sitemap.xml'], '/us/en/jobs/[^/]+', '/jobs/([^/]+)'],
  ['jnj', ['https://www.careers.jnj.com/sitemap.xml'], '/en/jobs/[^/]+', '/jobs/([^/]+)'],
  ['iqvia', ['https://jobs.iqvia.com/en/sitemap.xml'], '/en/jobs/[^/]+', '/jobs/([^/]+)'],
  ['labcorp', ['https://careers.labcorp.com/sitemap.xml'], '/job/\\d+', '/job/(\\d+)'],
  ['walmart', ['https://careers.walmart.com/sitemap.xml'], '/us/en/jobs/[^/]+', '/jobs/([^/]+)'],
  ['cardinal', ['https://jobs.cardinalhealth.com/sitemap.xml'], '/job', '/(\\d{6,})'],
  ...['mckesson careers.mckesson.com', 'hcsc careers.hcsc.com', 'astrazeneca careers.astrazeneca.com', 'sanofi jobs.sanofi.com', 'amgen careers.amgen.com', 'takeda jobs.takeda.com', 'icon careers.iconplc.com', 'bd jobs.bd.com', 'baxter jobs.baxter.com', 'caresource careers.caresource.com', 'parexel jobs.parexel.com', 'walgreens jobs.walgreens.com', 'elevance careers.elevancehealth.com', 'highmark careers.highmarkhealth.org', 'sentara www.sentaracareers.com', 'novartis www.novartis.com', 'wolterskluwer careers.wolterskluwer.com', 'uhg careers.unitedhealthgroup.com', 'gsk jobs.gsk.com', 'viatris jobs.viatris.com', 'moffitt careers.moffitt.org', 'csl jobs.csl.com', 'guidehouse careers.guidehouse.com', 'biogen jobs.biogen.com', 'gileadjobs jobs.gilead.com', 'bmsjobs jobs.bms.com', 'syneos jobs.syneoshealth.com', 'point32 careers.point32health.org', 'horizon careers.horizonblue.com', 'novonordisk careers.novonordisk-us.com', 'abbvie careers.abbvie.com', 'optumjobs jobs.unitedhealthgroup.com', 'kp www.kaiserpermanentejobs.org', 'molina careers.molinahealthcare.com', 'magellan careers.magellanhealth.com', 'evernorth careers.evernorth.com', 'teva careers.teva', 'bi jobs.boehringer-ingelheim.com', 'bayer talent.bayer.com', 'astellas careers.astellas.com', 'novavax jobs.novavax.com'].map((line) => { const [id, host] = line.split(' '); return [id, [`https://${host}/sitemap.xml`], '/jobs?/', '/(\\d{4,}|R-?\\d+)(?:/|$|-)']; }),
];
const cut = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const look = async ([id, maps, pattern, idp]) => {
  const out = [];
  const host = new URL(maps[0]).host;
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 1, timeoutMs: 40000 });
  const context = { source: { id, hosts: [host], options: { sitemaps: maps, jobUrlPattern: pattern, idPattern: idp } }, http, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30 };
  try {
    const { jobs, note } = await sitemap.list(context);
    const dates = jobs.map((j) => j.locationText.slice(0, 10)).filter(Boolean).sort();
    const pharm = jobs.filter((j) => /pharm|formular|medication|drug-info|medical-(?:info|writ|scien|affair)|pbm/i.test(j.url));
    out.push(`${id} ${host} jobs ${jobs.length} | lastmod ${dates.length} from ${dates[0] ?? '-'} to ${dates.at(-1) ?? '-'}, 30d ${dates.filter((d) => d >= cut(30)).length}, 7d ${dates.filter((d) => d >= cut(7)).length} | pharmacy words ${pharm.length} ${note}`);
    for (const job of [pharm[0], jobs[Math.floor(jobs.length / 2)]].filter(Boolean)) {
      const page = await http.request(job.url);
      const data = findJobPosting(page.text);
      if (data) out.push(`   ${page.status} ${job.url.slice(0, 130)}\n      LD ${JSON.stringify({ title: data.title, id: data.identifier?.value ?? data.identifier, posted: data.datePosted, until: data.validThrough, type: data.employmentType, tele: data.jobLocationType, req: data.applicantLocationRequirements, loc: JSON.stringify(data.jobLocation ?? null).slice(0, 170), words: String(data.description ?? '').length, org: data.hiringOrganization?.name }).slice(0, 620)}`);
      else out.push(`   ${page.status} ${page.finalUrl.slice(0, 130)} no LD, ${page.text.length} bytes, text: ${pageText(page.text).slice(0, 160).replace(/\s+/g, ' ')}`);
    }
  } catch (e) { out.push(`${id} ${host} FAILED ${e.message.slice(0, 140)}`); }
  return out.join('\n');
};
for (const text of await Promise.all(sites.map(look))) console.log(text);
