// Why Cardinal Health's public job list came back empty once: read it a few times, a minute apart.
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const get = async (u) => { const r = await fetch(u, { headers: { 'user-agent': agent } }); const t = await r.text(); return { status: r.status, type: r.headers.get('content-type'), modified: r.headers.get('last-modified'), cache: r.headers.get('cache-control'), age: r.headers.get('age'), size: t.length, text: t }; };
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const robots = await get('https://jobs.cardinalhealth.com/robots.txt'); console.log('ROBOTS', robots.status, robots.text.replace(/\s+/g, ' ').slice(0, 600));
await wait(2);
for (let n = 0; n < 4; n += 1) {
  const s = await get('https://jobs.cardinalhealth.com/jobs-site.xml'); const locs = [...s.text.matchAll(/<loc>\s*([^<]+)/g)].map((m) => m[1]);
  console.log('LIST', new Date().toISOString(), s.status, s.type, 'modified', s.modified, 'cache', s.cache, 'age', s.age, 'size', s.size, 'addresses', locs.length, 'job pages', locs.filter((l) => /\/search\/jobdetails\/[^/]+\/[0-9a-f-]{36}/.test(l)).length, '|', locs.slice(0, 2).join(' '), '|', s.text.slice(0, 300).replace(/\s+/g, ' '));
  if (n < 3) await wait(45);
}
