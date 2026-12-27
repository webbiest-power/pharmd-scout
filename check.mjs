const agent = 'PharmDScout/0.1 (+https://github.com/webbiest-power/pharmd-scout)';
const sites = `cvs jobs.cvshealth.com
cigna jobs.thecignagroup.com
humana careers.humana.com
elevance careers.elevancehealth.com
centene jobs.centene.com
cencora careers.cencora.com
cardinal jobs.cardinalhealth.com
mckesson careers.mckesson.com
hcsc careers.hcsc.com
lilly careers.lilly.com
merck jobs.merck.com
jnj www.careers.jnj.com
novartis www.novartis.com
bms careers.bms.com
gsk jobs.gsk.com
astrazeneca careers.astrazeneca.com
sanofi jobs.sanofi.com
amgen careers.amgen.com
gilead careers.gilead.com
regeneron careers.regeneron.com
roche careers.roche.com
genentech careers.gene.com
takeda jobs.takeda.com
iqvia jobs.iqvia.com
icon careers.iconplc.com
parexel jobs.parexel.com
fortrea careers.fortrea.com
labcorp careers.labcorp.com
abbott www.jobs.abbott
bd jobs.bd.com
baxter jobs.baxter.com
danaher jobs.danaher.com
trinity jobs.trinity-health.org
sentara www.sentaracareers.com
highmark careers.highmarkhealth.org
vertex careers.vrtx.com
viatris careers.viatris.com
pfizer www.pfizer.com
caresource careers.caresource.com
uhg careers.unitedhealthgroup.com
walgreens jobs.walgreens.com
kroger www.krogerfamilycareers.com
walmart careers.walmart.com
optum careers.optum.com
ascension jobs.ascension.org
hca careers.hcahealthcare.com`.split('\n').map((line) => line.split(' '));
const get = async (url) => {
  try {
    const r = await fetch(url, { headers: { 'user-agent': agent, accept: '*/*' }, signal: AbortSignal.timeout(25000) });
    return { status: r.status, url: r.url, text: r.ok ? await r.text() : '', why: r.headers.get('cf-mitigated') ?? r.headers.get('server') ?? '' };
  } catch (e) { return { status: 0, text: '', why: e.cause?.code ?? e.message }; }
};
const pause = (s) => new Promise((r) => setTimeout(r, s * 1000));
const look = async ([id, host]) => {
  const lines = [];
  const robots = await get(`https://${host}/robots.txt`);
  const maps = [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  const star = /user-agent:\s*\*([\s\S]*?)(?=user-agent:|$)/i.exec(robots.text)?.[1] ?? '';
  const no = [...star.matchAll(/^\s*disallow:\s*(\S+)/gim)].map((m) => m[1]);
  lines.push(`${id} ${host} robots ${robots.status} ${robots.why} | sitemaps ${maps.length}: ${maps.slice(0, 3).join(' ')} | disallow ${no.slice(0, 8).join(' ')}`);
  let next = maps.find((m) => /us\/en|en-us|job/i.test(m)) ?? maps[0];
  for (let hop = 0; next && hop < 3; hop += 1) {
    await pause(1);
    const map = await get(next);
    const locs = [...map.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+)/g)].map((m) => m[1].trim());
    const index = /<sitemapindex/i.test(map.text);
    const jobs = locs.filter((l) => /\/job\/|\/jobs\/|\/job-/i.test(l));
    lines.push(`   map ${map.status} ${map.why} ${next} ${index ? 'index' : 'list'} ${locs.length} entries, ${jobs.length} jobs, dates ${/<lastmod>/.test(map.text)}, e.g. ${(jobs[0] ?? locs[0] ?? '').slice(0, 150)}`);
    if (!index) break;
    next = locs.find((l) => /job/i.test(l)) ?? locs[0];
  }
  return lines.join('\n');
};
for (const text of await Promise.all(sites.map(look))) console.log(text);
