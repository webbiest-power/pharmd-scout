// Places a job is open to: what the search-engine data on the page says, and what the hiring system's record on the same page says.
import { PoliteClient, hostTurns } from './src/http.ts';
import { findJobPosting } from './src/html.ts';
import * as sm from './src/connectors/sitemap.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const html = await (await fetch(`https://webbiest-power.github.io/pharmd-scout/?at=${Date.now()}`)).text();
const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
const grab = (text) => { const at = text.indexOf('phApp.ddo'); if (at < 0) return null; const start = text.indexOf('{', at); let depth = 0, inStr = false, esc = false; for (let i = start; i < text.length; i += 1) { const c = text[i]; if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; } else if (c === '"') inStr = true; else if (c === '{') depth += 1; else if (c === '}' && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; } } } return null; };
for (const j of data.jobs) {
  const host = new URL(j.url).host; if (!/jobs\.cvshealth|thecignagroup|cencora|humana|ascension|lilly|sutter|thermofisher|danaher|emdgroup|gsk|eisai/.test(host)) continue;
  const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(j.url); const job = grab(page.text)?.jobDetail?.data?.job ?? {}; const ld = findJobPosting(page.text);
    const short = (v) => JSON.stringify(v)?.slice(0, 420);
    const place = (p) => [p?.locationName, p?.cityState ?? p?.city, p?.state, p?.country, p?.location].filter(Boolean).join('/');
    console.log(`JOB ${j.employer} | ${j.requisitionId} | mine ${JSON.stringify(j.locations)} | field ${short(job.location)} ${short(job.cityStateCountry)} | multi ${short((Array.isArray(job.multi_location) ? job.multi_location : [job.multi_location]).map((p) => typeof p === 'string' ? p : place(p)))} | array ${short((job.multi_location_array ?? []).map?.((p) => p.location ?? p))} | primary ${short((job.primaryLocs ?? []).map?.(place))} | remaining ${short((job.remainingLocs ?? []).map?.(place))} | ld ${short([].concat(ld?.jobLocation ?? []).map((p) => [p.address?.addressLocality, p.address?.addressRegion].filter(Boolean).join(', ')))}`);
    if (j.requisitionId === 'R1129911') console.log('KEYS', Object.keys(job).filter((k) => /loc|state|city|place|region/i.test(k)).join(' '), '|', short(job.stateName), short(job.additionalLocations), short(job.locationsText));
  } catch (e) { console.log(`JOB ${j.requisitionId} ${e.message}`); }
}
