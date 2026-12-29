// part "list": what changed on the public list since yesterday morning.
// part "roles": saved postings that name a pharmacist among the people they want, and what the app says about each.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { all, openDb } from './src/db.ts';
import { classify } from './src/classify/index.ts';
import { loadSemanticMatcher } from './src/classify/semantic.ts';
import { textToBlocks } from './src/html.ts';
import { toSegments } from './src/classify/text.ts';
const part = process.env.PART;
if (part === 'list') {
  const html = await (await fetch(`https://webbiest-power.github.io/pharmd-scout/?at=${Date.now()}`)).text();
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]); const before = JSON.parse(readFileSync('before.json', 'utf8'));
  console.log(`ONLINE built ${data.builtAt}: ${data.jobs.length} jobs, ${data.jobs.filter((j) => j.postedOn >= '2026-12-22').length} last 7 days, ${data.status.review.length} unclear, rules ${data.status.review[0]?.result?.version}, newest ${data.meta.newestOn}`);
  console.log(`READ ${JSON.stringify(Object.fromEntries(Object.entries(data.meta.readByDay ?? {}).slice(-12)))}`);
  const packed = gzipSync(JSON.stringify(data)).toString('base64'); for (let at = 0; at < packed.length; at += 2000) console.log(`DATA ${packed.slice(at, at + 2000)}`);
  for (const x of data.status.sources) if (x.enabled && x.last_status !== 'complete' && !['failed', 'blocked'].includes(x.last_status)) console.log(`PARTLY ${x.employer} | ${x.id} | ${x.last_status} | listed ${x.listed} of ${x.reported_total} | fetched ${x.details_fetched} reused ${x.details_reused} failed ${x.details_failed} deferred ${x.details_deferred} | ${x.last_error ?? ''} | ${x.last_success_at}`);
  console.log(`SCAN ${JSON.stringify({ ...data.meta.lastScan, failed: data.meta.lastScan.failed.length })} unclear by day ${JSON.stringify(data.meta.unclearByDay ?? {})}`);
  const now = new Map(data.jobs.map((j) => [j.url, j]));
  for (const [url, j] of Object.entries(before.jobs)) if (!now.has(url)) console.log(`GONE ${j.employer} | ${j.title} | ${j.postedOn} | ${url}`);
  for (const j of data.jobs) { const old = before.jobs[j.url]; if (!old) { console.log(`NEW ${j.employer} | ${j.title} | ${j.postedOn} | first seen ${j.firstSeenAt} | ${j.url}`); continue; } const changes = ['postedOn', 'title', 'degree', 'license', 'remote', 'pay', 'closesOn', 'travel'].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(j[k])); if (changes.length) console.log(`CHANGED ${j.employer} | ${j.title} | ${changes.map((k) => `${k}: ${JSON.stringify(old[k])} -> ${JSON.stringify(j[k])}`).join(' ; ').slice(0, 600)} | ${j.url}`); }
  for (const r of data.status.review) if (!before.review.includes(r.url)) console.log(`UNCLEAR ${r.employer} | ${r.title} | ${r.posted_on} | ${r.result.reasons.join(' / ')} | ${r.url}`);
} else {
  const db = openDb(); const semantic = await loadSemanticMatcher();
  const names = Object.fromEntries(all(db, 'SELECT id, name FROM employers').map((r) => [r.id, r.name]));
  const NAME = /\bpharmacists?\b/i; const DEGREE = /\bpharmacy\b/i;
  const PROFESSION = /\b(?:nurses?|nursing|RNs?|NPs?|physicians?|PAs?|MDs?|dietitians?|scientists?|clinicians?|veterinarians?|(?:health\s?care|medical|clinical)\s+professionals?|medicine|social workers?|therapists?|HCPs?)\b/;
  const rows = all(db, "SELECT p.*, c.decision, c.result FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE p.closed_at IS NULL AND (p.posted_on IS NULL OR p.posted_on >= '2026-11-29') AND p.description LIKE '%pharmac%'");
  console.log(`ROWS ${rows.length} open postings from the last 30 days that contain "pharmac"`);
  const seen = new Map(); let jobs = 0; const tally = {};
  for (const r of rows) {
    const result = JSON.parse(r.result); const key = `${r.decision}/${result.remote?.status}/${result.country}`; tally[key] = (tally[key] ?? 0) + 1;
    if (/technician|\btech\b|intern\b|student|\baide\b|clerk|cashier/i.test(r.title)) continue;
    const parts = toSegments(textToBlocks(r.description)).filter((s) => s.section !== 'boilerplate');
    const hits = parts.filter((s) => (NAME.test(s.text) || (DEGREE.test(s.text) && PROFESSION.test(s.text))) && ['required', 'preferred', 'qualifications'].includes(s.section) || (NAME.test(s.text) && /\b(?:must be|background|seeking|looking for|experience as|prefer|required|licensed|equivalent)\b/i.test(s.text)));
    if (!hits.length || r.decision !== 'exclude') continue;
    // Wording, once each, whatever the job's place.
    for (const s of hits) { const w = s.text.slice(0, 230); const at = seen.get(w); if (at) at.n += 1; else seen.set(w, { n: 1, section: s.section, employer: names[r.employer_id], where: `${result.remote?.status}/${result.country}`, reason: result.reasons.join(' / ').slice(0, 60) }); }
    if (result.remote?.status === 'not remote' || result.country === 'foreign') continue;
    jobs += 1;
    console.log(`\nMISSED? ${names[r.employer_id]} | ${r.title} | posted ${r.posted_on} | ${JSON.parse(r.locations).join('; ').slice(0, 100)} | label ${r.work_type_label ?? '-'} | remote ${result.remote?.status} | ${result.reasons.join(' / ').slice(0, 120)} | ${r.url}`);
    for (const s of hits.slice(0, 5)) { const at = Math.max(0, s.text.search(/pharmac/i)); console.log(`   [${s.section}] ${s.text.slice(Math.max(0, at - 130), at + 130)}`); }
  }
  console.log(`\nTALLY ${JSON.stringify(tally)}\nJOBS ${jobs} not ruled out by place, WORDINGS ${seen.size}`);
  for (const [w, x] of [...seen].sort((a, b) => b[1].n - a[1].n).slice(0, 700)) if (PROFESSION.test(w) || /background|must be|experience as/i.test(w)) console.log(`WORDING ${x.n}x [${x.section}] ${x.where} | ${x.employer} | ${w}`);
}
