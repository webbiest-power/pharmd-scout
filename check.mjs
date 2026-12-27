import { PoliteClient } from './src/http.ts';
import { findJobPosting, pageHeading, pageText } from './src/html.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const client = (host) => new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 1, timeoutMs: 30000, minDelayMs: 1000 });
// 1. SuccessFactors sites: what do their pages carry?
await Promise.all(['jobs.boehringer-ingelheim.com', 'careers.novonordisk.com', 'careers.astellas.com'].map(async (host) => {
  const http = client(host); const lines = [];
  try {
    const map = await http.request(`https://${host}/sitemap.xml`, { maxBytes: 60000000 });
    const urls = [...map.text.matchAll(/<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+))?/g)].map((m) => [m[1], m[2]]).filter(([u]) => /\/job\/.+\/\d+\/?$/.test(u));
    lines.push(`== ${host} ${urls.length} ${urls.slice(0, 2).join(' ')}`);
    const picks = [...urls.filter(([u]) => /remote|CT-|NJ-|IL-|-US-|United-States|Ridgefield|Plainsboro|Northbrook/i.test(u)).slice(0, 3)];
    for (const [url] of picks) {
      const page = await http.request(url);
      const tags = [...page.text.matchAll(/<[^>]*\bitemprop="([^"]+)"[^>]*>/g)].map((m) => `${m[1]}${/content="([^"]*)"/.exec(m[0]) ? `=${/content="([^"]*)"/.exec(m[0])[1].slice(0, 80)}` : ''}`);
      lines.push(`-- ${page.status} ${url.slice(0, 160)}\n   H1 ${pageHeading(page.text)}\n   PROPS ${[...new Set(tags)].slice(0, 24).join(' | ')}`);
      const text = pageText(page.text).split('\n').map((l) => l.trim()).filter(Boolean); const at = text.findIndex((l) => /apply now/i.test(l));
      lines.push(`   TEXT ${text.slice(Math.max(0, at - 6), at + 26).map((l) => l.slice(0, 120)).join(' / ')}`.slice(0, 1500));
    }
  } catch (e) { lines.push(`== ${host} FAILED ${e.message}`); }
  console.log(lines.join('\n'));
}));
// 2. More employers.
const hosts = `careers.medimpact.com careers.navitus.com careers.abarcahealth.com careers.rxbenefits.com careers.wellmark.com careers.medmutual.com jobs.premera.com careers.regence.com careers.scanhealthplan.com careers.healthpartners.com careers.medica.com jobs.selecthealth.org careers.alignmenthealthcare.com jobs.emdgroup.com careers.emdgroup.com jobs.merckgroup.com careers.lundbeck.com careers.ferring.com jobs.hikma.com careers.hikma.com careers.sunpharma.com careers.eisai.com careers.us.eisai.com careers.fresenius-kabi.com careers.grifols.com jobs.zoetis.com careers.zoetis.com careers.bausch.com careers.organon.com jobs.organon.com careers.novartis.com careers.supernus.com careers.exelixis.com careers.ionis.com careers.sarepta.com careers.ultragenyx.com careers.acadia.com jobs.dexcom.com careers.dexcom.com careers.dsi.com careers.coherus.com jobs.evernorth.com careers.pharmerica.com careers.brightspringhealth.com jobs.brightspringhealth.com careers.omnicell.com jobs.omnicell.com careers.wolterskluwer.com careers.clarivate.com careers.cardinalhealth.com careers.parexel.com careers.ppd.com careers.eversana.com jobs.eversana.com careers.lumanity.com careers.publicishealth.com careers.klick.com careers.avalerehealth.com careers.syneoshealth.com careers.certara.com careers.veeva.com jobs.optumrx.com careers.adventhealth.com jobs.adventhealth.com jobs.clevelandclinic.org jobs.nyulangone.org careers.nyp.org careers.mountsinai.org jobs.cedars-sinai.edu careers.cshs.org jobs.stanfordhealthcare.org careers.uchealth.org jobs.uchealth.org careers.vumc.org jobs.dukehealth.org careers.dukehealth.org jobs.mercy.net careers.mercy.net careers.trihealth.com careers.prismahealth.org jobs.novanthealth.org careers.novanthealth.org jobs.inova.org careers.sharp.com careers.scripps.org careers.hackensackmeridianhealth.org jobs.rwjbh.org careers.rwjbh.org careers.va.gov`.split(/\s+/);
await Promise.all(hosts.map(async (host) => {
  const http = client(host); const lines = [];
  try {
    const robots = await http.request(`https://${host}/robots.txt`);
    const maps = robots.status === 200 ? [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
    const queue = [...new Set([...maps.filter((m) => { try { return new URL(m).host === host && !/\/(?:fr|de|es|it|ja|zh|pt|pl|ko|nl|ru|tr|cs|hu)(?:[-_/]|$)/i.test(m); } catch { return false; } }).slice(0, 4), `https://${host}/sitemap.xml`])];
    const jobs = new Map(); let read = 0; let bad = '';
    while (queue.length && read < 6) {
      const url = queue.shift(); read += 1;
      try {
        const map = await http.request(url, { maxBytes: 60000000 });
        if (map.status !== 200) { bad = `map ${map.status}`; continue; }
        for (const m of map.text.matchAll(/<(url|sitemap)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
          const loc = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/i.exec(m[2])?.[1]; if (!loc) continue;
          if (m[1].toLowerCase() === 'sitemap') { if (new URL(loc).host === host) queue.push(loc); } else if (/\/(?:jobs?|careers?|positions?)\/.*(?:\d{3,}|[0-9A-F]{16})/i.test(loc)) jobs.set(loc, /<lastmod>([^<]+)/i.exec(m[2])?.[1]?.slice(0, 10) ?? '');
        }
      } catch (e) { bad = e.message.slice(0, 80); }
    }
    if (!jobs.size) return void console.log(`none ${host} robots ${robots.status} maps ${maps.length} ${bad}`);
    const dates = [...jobs.values()].filter(Boolean).sort();
    const pharm = [...jobs.keys()].filter((u) => /pharm|formular|medication|medical-(?:info|writ|scien|affair)/i.test(u));
    lines.push(`FOUND ${host} robots ${robots.status} jobs ${jobs.size} lastmod ${dates[0] ?? '-'}..${dates.at(-1) ?? '-'} pharmacy ${pharm.length} remote ${[...jobs.keys()].filter((u) => /remote|virtual/i.test(u)).length} maps ${maps.slice(0, 2).join(' ')}`);
    const pick = pharm.find((u) => /remote|virtual/i.test(u)) ?? pharm[0] ?? [...jobs.keys()][0];
    const page = await http.request(pick); const d = findJobPosting(page.text);
    lines.push(`   PAGE ${page.status} ${pick.slice(0, 170)} ${/phApp\.ddo/.test(page.text) ? 'PHENOM' : /talentbrew/.test(page.text) ? 'RADANCY' : /itemprop="datePosted"/.test(page.text) ? 'MICRODATA' : ''} ${d ? `LD id ${JSON.stringify(d.identifier?.value ?? d.identifier)?.slice(0, 60)} posted ${d.datePosted} words ${String(d.description ?? '').length} loc ${JSON.stringify(d.jobLocation ?? null).slice(0, 160)}` : `no LD: ${pageText(page.text).replace(/\s+/g, ' ').slice(0, 120)}`}`);
  } catch (e) { lines.push(`none ${host} ${e.message.slice(0, 100)}`); }
  console.log(lines.join('\n'));
}));
