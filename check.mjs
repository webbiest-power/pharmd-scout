import { PoliteClient } from './src/http.ts';
import { findJobPosting, pageText } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const hosts = `jobs.thermofisher.com careers.novonordisk.com www.novonordisk.com www.careers.teva careers.ucb.com jobs.medtronic.com jobs.bostonscientific.com careers.stryker.com jobs.edwards.com careers.jazzpharma.com careers.incyte.com careers.biomarin.com careers.alnylam.com careers.otsuka-us.com careers.daiichisankyo.us www.sandoz.com jobs.mayoclinic.org jobs.clevelandclinic.org jobs.adventhealth.com www.commonspirit.careers providence.jobs jobs.sutterhealth.org jobs.intermountainhealthcare.org careers.bannerhealth.com jobs.geisinger.org careers.upmc.com jobs.nyulangone.org jobs.northwell.edu careers.aah.org careers.bcbsm.com careers.blueshieldca.com jobs.bcbsnc.com careers.guidewell.com careers.carefirst.com careers.cambiahealth.com jobs.lifethc.com careers.navitus.com careers.medpace.com www.krogerfamilycareers.com www.pfizer.com www.biogen.com careers.regeneron.com www.sentaracareers.com careers.baptisthealth.net careers.point32health.org jobs.sharecare.com careers.optum.com jobs.genesiscare.com careers.astellas.com jobs.boehringer-ingelheim.com careers.wellsky.com careers.option-care.com careers.optioncarehealth.com jobs.biomerieux.com careers.philips.com jobs.nm.org careers.ochsner.org jobs.hackensackmeridianhealth.org jobs.mountsinai.org careers.childrens.com jobs.uhhospitals.org careers.houstonmethodist.org careers.hcahealthcare.com jobs.ssmhealth.com jobs.advocatehealth.org careers.emblemhealth.com careers.healthfirst.org careers.independenceblue.com careers.ibx.com careers.priorityhealth.com careers.corewellhealth.org careers.bluecrossma.org careers.bluecrossnc.com careers.bluekc.com`.split(/\s+/);
await Promise.all(hosts.map(async (host) => {
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 1, timeoutMs: 30000, minDelayMs: 1000 });
  const lines = [];
  try {
    const robots = await http.request(`https://${host}/robots.txt`);
    const maps = robots.status === 200 ? [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
    lines.push(`${host} robots ${robots.status} sitemaps ${maps.length} ${maps.slice(0, 3).join(' ')}`);
    const queue = [...new Set([...maps.filter((m) => new URL(m).host === host && !/\/(?:fr|de|es|it|ja|zh|pt|pl|ko|nl|ru|tr|cs|hu)(?:[-_/]|$)/i.test(m)).slice(0, 4), `https://${host}/sitemap.xml`])];
    const jobs = new Map(); let read = 0;
    while (queue.length && read < 7) {
      const url = queue.shift(); read += 1;
      try {
        const map = await http.request(url, { maxBytes: 60000000 });
        if (map.status !== 200) { lines.push(`   map ${map.status} ${url}`); continue; }
        for (const m of map.text.matchAll(/<(url|sitemap)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
          const loc = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/i.exec(m[2])?.[1]; if (!loc) continue;
          if (m[1].toLowerCase() === 'sitemap') { if (new URL(loc).host === host) queue.push(loc); } else if (/\/(?:jobs?|careers?|positions?|vacanc\w+)\/.*\d{3,}/i.test(loc)) jobs.set(loc, /<lastmod>([^<]+)/i.exec(m[2])?.[1]?.slice(0, 10) ?? '');
        }
      } catch (e) { lines.push(`   map FAILED ${url} ${e.message.slice(0, 90)}`); }
    }
    const dates = [...jobs.values()].filter(Boolean).sort();
    const pharm = [...jobs.keys()].filter((u) => /pharm|formular|medication|medical-(?:info|writ|scien|affair)/i.test(u));
    lines.push(`   JOBS ${jobs.size} lastmod ${dates[0] ?? '-'}..${dates.at(-1) ?? '-'} pharmacy ${pharm.length} remote ${[...jobs.keys()].filter((u) => /remote|virtual/i.test(u)).length}`);
    const pick = pharm.find((u) => /remote|virtual/i.test(u)) ?? pharm[0] ?? [...jobs.keys()][0];
    if (pick) { const page = await http.request(pick); const d = findJobPosting(page.text); lines.push(`   PAGE ${page.status} ${pick.slice(0, 170)} ${/phApp\.ddo/.test(page.text) ? 'PHENOM' : /talentbrew/.test(page.text) ? 'RADANCY' : ''} ${d ? `LD id ${JSON.stringify(d.identifier?.value ?? d.identifier)?.slice(0, 60)} posted ${d.datePosted} words ${String(d.description ?? '').length} loc ${JSON.stringify(d.jobLocation ?? null).slice(0, 200)}` : `no LD: ${pageText(page.text).replace(/\s+/g, ' ').slice(0, 120)}`}`); }
  } catch (e) { lines.push(`${host} FAILED ${e.message.slice(0, 120)}`); }
  console.log(lines.join('\n'));
}));
const pf = new PoliteClient({ allowedHosts: ['www.pfizer.com'], userAgent: agent, attempts: 1, timeoutMs: 30000 });
for (const url of ['https://www.pfizer.com/about/careers/search-results', 'https://www.pfizer.com/about/careers/results?q=pharmd']) { try { const p = await pf.request(url); console.log('PFIZER', p.status, p.finalUrl, p.text.length, [...p.text.matchAll(/href="([^"]*careers\/detail[^"]*)"/g)].slice(0, 5).map((m) => m[1]).join(' '), pageText(p.text).replace(/\s+/g, ' ').slice(0, 200)); } catch (e) { console.log('PFIZER', url, e.message); } }
