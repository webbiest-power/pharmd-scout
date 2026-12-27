// Is a job that Cencora's search shows anywhere in the list the site publishes?
import { PoliteClient, hostTurns } from './src/http.ts';
import { loadRegistry, sourcesOf } from './src/registry.ts';
import { readFileSync } from 'node:fs';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)';
const turns = hostTurns();
for (const [id, wanted] of [['cencora-careers', ['R2621809', 'R2618586', 'R2614511', 'R2617445', 'R2619710', 'R2621473', 'R2619700', 'R2619729', 'R2620398']], ['cvs-careers', []], ['thermo-careers', []], ['humana-careers', []]]) {
  const source = sourcesOf(loadRegistry()).find((s) => s.id === id);
  const http = new PoliteClient({ allowedHosts: source.hosts, userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1000, system: 'phenom', turns });
  const start = source.options.sitemaps[0]; console.log(id, JSON.stringify(source.options).slice(0, 400));
  const robots = await http.request(new URL('/robots.txt', start).href).catch((e) => ({ text: e.message })); console.log('ROBOTS', robots.text.slice(0, 1500).replace(/\r?\n/g, ' / '));
  const queue = [...source.options.sitemaps]; const seen = new Set(); let all = [];
  while (queue.length && seen.size < 60) {
    const url = queue.shift(); if (seen.has(url)) continue; seen.add(url);
    const page = await http.request(url); const locs = [...page.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+)/g)].map((m) => m[1].trim());
    console.log(`  ${url}: status ${page.status}, ${page.text.length} letters, ${locs.length} addresses, first ${locs[0]?.slice(0, 120)}`);
    if (/<sitemapindex/i.test(page.text)) queue.push(...locs); else all.push(...locs);
  }
  const jobs = all.filter((u) => /\/job\//.test(u)); const ids = jobs.map((u) => u.split('/job/')[1].split('/')[0]);
  console.log(`  ${all.length} addresses, ${jobs.length} jobs, ${new Set(ids).size} different numbers; places ${JSON.stringify(Object.fromEntries(Object.entries(jobs.reduce((n, u) => { const k = u.split('/job/')[0]; n[k] = (n[k] ?? 0) + 1; return n; }, {}))))}`);
  for (const w of wanted) console.log(`  ${w}: ${all.filter((u) => u.includes(w)).join(' ') || 'nowhere'}`);
}
