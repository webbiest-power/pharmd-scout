const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const map = await (await fetch('https://jobs.boehringer-ingelheim.com/sitemap.xml', { headers: { 'user-agent': agent } })).text();
const url = [...map.matchAll(/<loc>([^<]+1459816533\/?)<\/loc>/g)][0]?.[1];
const html = await (await fetch(url, { headers: { 'user-agent': agent } })).text();
for (const word of ['Doctoral degree', 'formal training']) { const at = html.indexOf(word); console.log(url, JSON.stringify(html.slice(at - 260, at + 60))); }
