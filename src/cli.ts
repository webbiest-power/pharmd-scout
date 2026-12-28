import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyFilters, fromParams } from '../web/filter.js';
import { compareFacts, compareWithHandRead, compareWithKey, sampleJobs, titleSearchReport, type AnswerKey } from './audit.ts';
import { captureClient, readCapture, recordCapture } from './capture.ts';
import { createAiReader } from './classify/ai.ts';
import { loadSemanticMatcher } from './classify/semantic.ts';
import { insert, one, openDb, run } from './db.ts';
import { publishedJobs, reviewQueue, sourceStatus, today } from './feed.ts';
import { loadRegistry, syncRegistry } from './registry.ts';
import { classifyPosting, cutOff, scan, ScanBusy } from './scan.ts';
import { whatIsDue } from './worker.ts';

const HELP = `PharmD Scout commands

  npm run scan                              Scan every employer now
  npm run scan -- --source prime-workday    Scan one source
  npm run scan -- --minutes 20              Stop after 20 minutes. The same command continues later
  npm run scan -- --if-due                  Do nothing unless the last search is about six hours old or was cut off
  npm run cli -- status                     Show the last scan of each source
  npm run cli -- jobs [--days 30] [--view hidden]   List matches with links
  npm run cli -- review                     Show jobs that need a person to decide
  npm run cli -- approve <id> [--note "why"] [--degree Accepted] [--views eligible]
  npm run cli -- reject <id> [--note "why"]
  npm run cli -- links                      Re-test links that failed for a temporary reason
  npm run cli -- capture <folder> ...       Load employer pages copied from a browser
  npm run cli -- audit-key <key.json>       Compare the app with a hand-built answer key
  npm run cli -- audit-hand <file.json>     Compare the app with postings a person has read
  npm run cli -- audit-facts <file.json>    Compare where you can live and pay with a hand-written list
  npm run cli -- audit-sample [--size 20] [--seed 1]   Draw a random sample to check by hand
  npm run cli -- title-report [--days 7]    Count what a title search would miss
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: 'string', multiple: true }, max: { type: 'string' }, minutes: { type: 'string' }, 'if-due': { type: 'boolean' }, days: { type: 'string' }, view: { type: 'string' }, note: { type: 'string' }, by: { type: 'string' },
    degree: { type: 'string' }, views: { type: 'string' }, size: { type: 'string' }, seed: { type: 'string' }, at: { type: 'string' }, out: { type: 'string' },
  },
});
const [command, ...rest] = positionals;
const print = (value: unknown) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const db = openDb();
const now = values.at ? new Date(values.at) : new Date();
const feed = () => applyFilters(publishedJobs(db, now), fromParams(new URLSearchParams({ days: values.days ?? '7', view: values.view ?? 'all' })), today(now));

switch (command) {
  case 'scan':
  case 'links': {
    syncRegistry(db, loadRegistry());
    // GitHub starts scheduled searches hours late and drops some. So it asks often, and this decides. An hour early is fine.
    if (values['if-due'] && whatIsDue(db, new Date(Date.now() + 3_600_000), 0)?.kind !== 'scan') {
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'skip=true\n');
      print('The last search is recent enough. Nothing to do yet.');
      break;
    }
    const minutes = Number(values.minutes ?? 0);
    if (!(minutes >= 0)) throw new Error('--minutes needs a number, such as 20');
    const limit = minutes === 0 ? undefined : setTimeout(() => {
      cutOff(db, new Date().toISOString());
      // On GitHub this tells the next step that there is more to read.
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'more=true\n');
      print(`Stopped after ${minutes} minutes. The same command continues where this one stopped.`);
      db.close();
      process.exit(0);
    }, minutes * 60_000);
    try {
      const outcome = await scan(db, { trigger: 'cli', sourceIds: values.source, maxDetails: values.max ? Number(values.max) : undefined, linksOnly: command === 'links', log: print });
      if (outcome.results.some((result) => result.status === 'failed' || result.status === 'blocked')) process.exitCode = 2;
    } catch (error) {
      if (!(error instanceof ScanBusy)) throw error;
      print('Another scan is already running. Wait for it to finish, or stop that program first.');
      process.exitCode = 3;
    } finally {
      clearTimeout(limit);
    }
    break;
  }
  case 'capture': {
    syncRegistry(db, loadRegistry());
    const captures = rest.map(readCapture);
    const latest = new Date(Math.max(...captures.map((capture) => Date.parse(capture.capturedAt))));
    await scan(db, {
      trigger: 'capture', now: () => latest, log: () => {}, sourceIds: captures.map((capture) => capture.source),
      makeClient: (source) => captureClient(captures.find((capture) => capture.source === source.id)!, source),
    });
    for (const capture of captures) recordCapture(db, capture);
    for (const row of sourceStatus(db).filter((item) => captures.some((capture) => capture.source === item.id))) print(`${row.brand ?? row.employer}: ${row.details_fetched ?? 0} copied postings loaded, ${row.matched ?? 0} matches, ${row.in_review ?? 0} for review`);
    break;
  }
  case 'status':
    for (const row of sourceStatus(db)) {
      print(`${row.employer} (${row.id})\n  ${row.enabled ? row.last_status ?? 'never scanned' : 'off'}${row.finished_at ? `, finished ${row.finished_at}` : ''}\n  site total ${row.reported_total ?? 'not given'}, listed ${row.listed ?? 0}, read ${row.details_fetched ?? 0}, reused ${row.details_reused ?? 0}, too old ${row.skipped_old ?? 0}, outside U.S. ${row.skipped_non_us ?? 0}, failed ${row.details_failed ?? 0}\n  matches ${row.matched ?? 0}, in review ${row.in_review ?? 0}\n  ${row.last_error ?? row.coverage_note ?? ''}`);
    }
    break;
  case 'jobs':
    for (const job of feed()) print(`#${job.id} ${job.title}\n  ${job.employer}, posted ${job.postedOn}, degree ${job.degree.status}, license ${job.license.status}, ${job.views.join(' + ')}\n  ${job.url}`);
    break;
  case 'review':
    for (const row of reviewQueue(db)) print(`#${row.id} ${row.title} (${row.employer}, ${row.requisition_id}, posted ${row.posted_on})\n  ${row.result.reasons.join('\n  ')}\n${row.result.evidence.qualification.map((item: any) => `  > ${item.text}`).join('\n')}\n  ${row.url}`);
    break;
  case 'approve':
  case 'reject': {
    const id = Number(rest[0]);
    const posting = one(db, 'SELECT content_hash FROM postings WHERE id = ?', id);
    if (!posting) throw new Error(`There is no job ${rest[0]}`);
    run(db, 'DELETE FROM reviews WHERE posting_id = ?', id);
    insert(db, 'reviews', { posting_id: id, content_hash: posting.content_hash, outcome: command, overrides: JSON.stringify({ degree: values.degree, views: values.views?.split(',') }), reviewer: values.by ?? 'owner', note: values.note ?? null, reviewed_at: now.toISOString() });
    const result = await classifyPosting(db, id, { semantic: await loadSemanticMatcher(), ai: createAiReader(db), now: () => now });
    print(`#${id} is now: ${result.decision}`);
    break;
  }
  case 'audit-key': {
    const key = JSON.parse(readFileSync(rest[0]!, 'utf8')) as AnswerKey;
    const report = compareWithKey(db, key, now);
    print(report);
    if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
    break;
  }
  case 'audit-hand': {
    const report = compareWithHandRead(db, JSON.parse(readFileSync(rest[0]!, 'utf8')), now);
    print(report);
    if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
    break;
  }
  case 'audit-facts':
    print(compareFacts(db, JSON.parse(readFileSync(rest[0]!, 'utf8')), now));
    break;
  case 'audit-sample': {
    const sample = sampleJobs(feed(), Number(values.size ?? 20), Number(values.seed ?? 1));
    print(sample.map((job) => ({ id: job.id, employer: job.employer, requisitionId: job.requisitionId, title: job.title, postedOn: job.postedOn, degree: job.degree.status, license: job.license.status, url: job.url })));
    break;
  }
  case 'title-report':
    print(titleSearchReport(feed()));
    break;
  default:
    print(HELP);
}
