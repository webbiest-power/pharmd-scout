// Why five jobs left the list, and the key lines of the new ones, from the pages as they are now.
import { all, get, openDb } from './src/db.ts';
import { PoliteClient, hostTurns } from './src/http.ts';
import { blocksToText, htmlToBlocks, pageText } from './src/html.ts';
import { jobData } from './src/connectors/sitemap.ts';
import { judgePage } from './src/verify.ts';
const agent = 'PharmDScout/0.1 (personal job search app; +https://github.com/webbiest-power/pharmd-scout)'; const turns = hostTurns();
const db = openDb();
const urls = {
  gone: ['https://jobs.ascension.org/us/en/job/AHEAHUUS33212EXTERNALENUS/Senior-Director-Infusion-Pharmacy-Operations', 'https://careers.cencora.com/us/en/job/R2620955/Managing-Consultant-Health-System-Specialty-Pharmacy', 'https://careers.unitedhealthgroup.com/job/eden-prairie/ceo-cps-solutions/34088/104943858416', 'https://www.kaiserpermanentejobs.org/job/renton/pharmacist-i-tpt/641/105176840592', 'https://www.kaiserpermanentejobs.org/job/renton/pharmacist-i-tpt/641/105176840560'],
  fresh: ['https://careers.unitedhealthgroup.com/job/houston/pharmacist-pa-appeals/34088/105210169600', 'https://careers.humana.com/us/en/job/R-441198/Retail-Pharmacy-Clinical-Services-Lead', 'https://careers.ochsner.org/job/new-orleans/remote-order-verification-pharmacist/47519/105212722176', 'https://jobs.walgreens.com/en/job/tennessee/hybrid-pharmacist-retail-remote-tn/1242/105220246064', 'https://careers.cencora.com/us/en/job/R2613263/Managing-Director-CGT-Health-Systems-Market-Solutions'],
};
console.log('COLUMNS', all(db, "SELECT name FROM pragma_table_info('postings')").map((r) => r.name).join(' '));
for (const [kind, list] of Object.entries(urls)) for (const url of list) {
  const p = get(db, 'SELECT p.*, c.decision, c.result FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id WHERE p.url = ?', url);
  const { description, result, content_hash, ...facts } = p ?? {};
  console.log(`\n${kind.toUpperCase()} ${url}\n  saved: ${JSON.stringify(facts).slice(0, 900)}`);
  const r = result ? JSON.parse(result) : null; if (r) console.log(`  reading: ${r.decision} | ${r.reasons?.join(' / ')} | exp ${r.experience?.join(' ; ')} | remote ${JSON.stringify(r.remote)} | hours ${JSON.stringify(r.hours)} | ${r.employment} | why ${r.why}`);
  for (const e of [...(r?.evidence?.qualification ?? []), ...(r?.evidence?.remote ?? [])]) console.log(`    ${e.proves ?? 'remote'}: ${e.text}`);
  const host = new URL(url).host; const http = new PoliteClient({ allowedHosts: [host], userAgent: agent, attempts: 2, timeoutMs: 60000, minDelayMs: 1500, turns });
  try {
    const page = await http.request(url); const text = pageText(page.text); const data = jobData(page.text);
    const verdict = p ? judgePage({ requisitionId: p.requisition_id, title: p.title, url, listingKey: null }, { status: page.status, finalUrl: page.finalUrl ?? page.url ?? url, text: page.text }) : null;
    console.log(`  now: ${page.status} | final ${page.finalUrl ?? page.url ?? '?'} | data title ${data?.title ?? '-'} | verdict ${JSON.stringify(verdict)} | apply words ${(text.match(/apply (?:now|today|online)|submit interest|apply for/gi) ?? []).slice(0, 4).join(', ')}`);
    const notice = /[^.\n]{0,80}(?:no longer (?:available|accepting|open)|has been filled|been closed|position is closed|job is closed|not found|expired)[^.\n]{0,60}/i.exec(text); console.log(`  notice: ${notice?.[0]?.trim() ?? '-'}`);
    if (kind === 'fresh') { const lines = (data?.description ? blocksToText(htmlToBlocks(String(data.description))) : text).split('\n').map((l) => l.trim()).filter(Boolean); for (const l of lines) if (/remote|home|telecommut|hybrid|reside|not eligible|schedule|shift|hours|weekend|years|licens|travel|on-?site/i.test(l)) console.log(`   ${l.slice(0, 330)}`); }
  } catch (e) { console.log(`  now: ${e.name} ${e.message} ${e.status ?? ''}`); }
}
console.log('\nSCANS'); for (const s of all(db, "SELECT * FROM scans WHERE started_at >= '2026-12-29' ORDER BY id")) console.log(JSON.stringify(s).slice(0, 300));
