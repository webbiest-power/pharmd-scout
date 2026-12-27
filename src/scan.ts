import { hostname } from 'node:os';
import { classify, RULES_VERSION, type Classification } from './classify/index.ts';
import { createAiReader, type AiReader } from './classify/ai.ts';
import { placeKind } from './classify/places.ts';
import { loadSemanticMatcher, type SemanticMatcher } from './classify/semantic.ts';
import { config, userAgent } from './config.ts';
import { connectors } from './connectors/index.ts';
import { HOME } from './connectors/sitemap.ts';
import { PostingGone, type Connector, type ConnectorContext, type ListedJob, type RawPosting, type SourceConfig } from './connectors/types.ts';
import { addDays, isPlausiblePosted, keepOriginalDate, localDate, UNDATED, type Posted } from './dates.ts';
import { all, getMeta, insert, one, parseJson, run, setMeta, transaction, update, type DB, type Row } from './db.ts';
import { blocksToText, htmlToBlocks, tidy } from './html.ts';
import { hostTurns, HttpError, PoliteClient, type HostTurns, type HttpClient } from './http.ts';
import { dedupeKey, hashOf } from './identity.ts';
import { employerName, isEmployerHost } from './registry.ts';
import { checkLink } from './verify.ts';

export interface ScanOptions {
  trigger: 'schedule' | 'manual' | 'cli' | 'capture' | 'retry';
  /** Leave out to scan every enabled source. */
  sourceIds?: string[];
  now?: () => Date;
  makeClient?: (source: SourceConfig) => HttpClient;
  semantic?: SemanticMatcher | null;
  ai?: AiReader | null;
  /** Upper limit on descriptions read per source in one scan. The rest wait for the next scan and are reported. */
  maxDetails?: number;
  /** Only re-check links that failed for a temporary reason. */
  linksOnly?: boolean;
  log?: (message: string) => void;
}

export interface SourceResult {
  sourceId: string;
  status: 'complete' | 'partial' | 'failed' | 'blocked';
  matched: number;
  note: string;
}

export class ScanBusy extends Error {}

/** A running scan leaves a sign of life every minute. After this long without one it has stopped, and another may start. */
const SILENT_MINUTES = 15;
const OLD_IN_A_ROW = 40;
/** A link tested less than this long ago, for example by the scan this one continues, is not tested again right away. */
const LINK_HOURS = 2;
export const INTERRUPTED = 'The scan was interrupted';
/** Employers read side by side. Each one's own site still gets one request at a time. */
const SIDE_BY_SIDE = 8;
/** What the employer's own search is asked for in the first look. It decides what is read first, never what is left out. */
const LOOK_FOR = ['PharmD remote', 'Doctor of Pharmacy remote', 'pharmacist remote', 'PharmD', 'Pharm.D.', 'RPh', 'pharmacist'];

/** The scan this very program is running in each database. */
const mine = new WeakMap<DB, number>();

/**
 * A scan stopped with Ctrl+C or a restart leaves no program behind. On the same machine that shows at once.
 * On GitHub every run gets a new machine and a copy of the database, and two runs never overlap, so a scan that
 * began on another machine was stopped with that run.
 */
function programIsGone(db: DB, scanId: number): boolean {
  const owner = parseJson<{ scan: number; host: string; pid: number } | null>(getMeta(db, 'scan_owner'), null);
  if (!owner || owner.scan !== scanId) return false;
  if (owner.host !== hostname()) return process.env.GITHUB_ACTIONS === 'true';
  if (owner.pid === process.pid) return mine.get(db) !== scanId;
  try {
    process.kill(owner.pid, 0); // Signal 0 only asks whether the program exists.
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** True while a scan is really at work. A scan cut off by a restart does not count. */
export function scanIsAlive(db: DB, now: Date): boolean {
  const running = one(db, "SELECT id, started_at FROM scans WHERE status = 'running' ORDER BY id DESC LIMIT 1");
  if (!running || programIsGone(db, running.id)) return false;
  const lastSign = Math.max(Date.parse(running.started_at), Date.parse(getMeta(db, 'scan_sign_of_life') ?? '') || 0);
  return now.getTime() - lastSign < SILENT_MINUTES * 60_000;
}

/** Marks whatever is running as cut off, so the next scan can continue at once. */
export function cutOff(db: DB, at: string): void {
  run(db, "UPDATE scans SET status = 'interrupted', finished_at = ? WHERE status = 'running'", at);
  run(db, "UPDATE source_scans SET status = 'failed', error = ?, finished_at = ? WHERE status = 'running'", INTERRUPTED, at);
}

/** When the scan that was cut off began, also across several cuts. Null when the last scan finished or is too old to build on. */
function cutSince(db: DB, now: Date): string | null {
  const cut = one(db, "SELECT MIN(started_at) AS since FROM scans WHERE status = 'interrupted' AND id > COALESCE((SELECT MAX(id) FROM scans WHERE status LIKE 'finished%' AND trigger <> 'capture'), 0)");
  const since = (cut?.since ?? null) as string | null;
  return since && now.getTime() - Date.parse(since) < config.scanIntervalHours * 3_600_000 ? since : null;
}

export async function scan(db: DB, options: ScanOptions): Promise<{ scanId: number; results: SourceResult[] }> {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});
  const startedAt = now().toISOString();
  if (options.trigger !== 'capture' && scanIsAlive(db, now())) throw new ScanBusy('A scan is already running');
  cutOff(db, startedAt);
  const since = options.sourceIds || options.trigger === 'capture' ? null : cutSince(db, now());
  const scanId = insert(db, 'scans', { trigger: options.trigger, started_at: startedAt });
  mine.set(db, scanId);
  setMeta(db, 'scan_owner', JSON.stringify({ scan: scanId, host: hostname(), pid: process.pid }));
  try {
    return await readSources(db, scanId, since, { ...options, now, log });
  } finally {
    mine.delete(db);
  }
}

/** `since` is set when an earlier scan was cut off. What was read after that moment is not read again. */
async function readSources(db: DB, scanId: number, since: string | null, options: ScanOptions & { now: () => Date; log: (message: string) => void }): Promise<{ scanId: number; results: SourceResult[] }> {
  const { now, log } = options;
  const semantic = options.semantic === undefined ? await loadSemanticMatcher() : options.semantic;
  const ai = options.ai === undefined ? createAiReader(db) : options.ai;
  // In the order of the employer list, where the insurers and pharmacy benefit managers come first.
  const wanted = all(db, 'SELECT * FROM sources WHERE enabled = 1 ORDER BY rowid').filter((row) => !options.sourceIds || options.sourceIds.includes(row.id));
  // New judging rules since then mean another visit: a job that now counts still needs its link checked.
  const judgedByOldRules = new Set(all(db, 'SELECT DISTINCT p.source_id FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE c.version <> ?', RULES_VERSION).map((row) => row.source_id));
  const rows = wanted.filter((row) => !(since && row.last_status === 'complete' && row.last_success_at >= since && !judgedByOldRules.has(row.id)));
  const lookedAt = (row: Row) => since !== null && (getMeta(db, firstLookKey(row.id, row.connector)) ?? '') >= since;
  if (rows.length < wanted.length) log(`Continuing the scan that was cut off. ${wanted.length - rows.length} career sites were already read.`);

  const ready: Ready = { ...options, now, log, semantic, ai };
  const turns = hostTurns();
  let lastSign = 0;
  const signOfLife = () => {
    if (now().getTime() - lastSign < 60_000) return;
    lastSign = now().getTime();
    setMeta(db, 'scan_sign_of_life', now().toISOString());
  };
  const runs = new Map<string, SourceRun>();
  const runOf = (row: Row): SourceRun => {
    if (!runs.has(row.id)) runs.set(row.id, startRun(db, scanId, row, ready, turns, signOfLife));
    return runs.get(row.id)!;
  };
  const results: SourceResult[] = [];
  const finish = async (row: Row) => {
    const result = await readInFull(db, scanId, runOf(row), ready);
    results.push(result);
    log(`${row.id}: ${result.status}, ${result.matched} matches. ${result.note}`);
  };

  if (!options.linksOnly && options.trigger !== 'capture') await freshen(db, scanId, wanted, runOf, ready);

  // Reading every description takes an hour or more the first time. So first come the sources that answer in one
  // request, and the postings each employer's own search finds for pharmacy words. Matches show within minutes.
  const early = options.linksOnly || options.trigger === 'capture' ? [] : rows.filter((row) => connectors[row.connector]!.readsAtOnce || (connectors[row.connector]!.search && row.last_status !== 'complete' && !lookedAt(row)));
  await sideBySide(early, async (row) => {
    if (connectors[row.connector]!.readsAtOnce) await finish(row);
    else await firstLook(db, scanId, runOf(row), ready);
  });
  if (early.length > 0) log('First look done. Now reading every posting.');
  // Then every posting is read, whatever its title or label says. Where many employers share one lane, the shortest
  // lists go first, so one huge employer does not hold up twenty others.
  const recent = async (row: Row): Promise<number> => {
    const { context, connector } = runOf(row);
    const cutoff = addDays(context.today, -context.windowDays);
    const { jobs } = await connector.list(context);
    return jobs.filter(({ posted }) => (posted.on ?? cutoff) >= cutoff && (posted.atLeastDaysOld ?? 0) < context.windowDays).length;
  };
  await sideBySide(rows.filter((row) => !results.some((result) => result.sourceId === row.id)), finish, options.linksOnly || options.trigger === 'capture' ? undefined : recent);

  prune(db, now());
  const worst = results.some((result) => result.status !== 'complete') ? 'finished with gaps' : 'finished';
  run(db, 'UPDATE scans SET status = ?, finished_at = ? WHERE id = ?', worst, now().toISOString(), scanId);
  return { scanId, results };
}

type Ready = ScanOptions & { now: () => Date; log: (message: string) => void; semantic: SemanticMatcher | null; ai: AiReader | null };

export const toSourceConfig = (row: Row): SourceConfig => {
  const settings = parseJson<{ hosts: string[]; options: Record<string, any>; minDelayMs?: number }>(row.config, { hosts: [], options: {} });
  return { id: row.id, employerId: row.employer_id, connector: row.connector, careersUrl: row.careers_url, method: row.method, ...settings };
};

const firstLookKey = (sourceId: string, connector: string): string => `first_look:${connector}:${sourceId}`;

/** Career sites run by the same company, such as Phenom, are visited one at a time. The registry names the company. */
const systemOf = (row: Row): string | undefined => parseJson<any>(row.config, {}).options?.system;

/**
 * Runs one employer's career sites one after the other, and a few employers next to each other. Sites that share a
 * hiring system take turns in a lane of their own, so they never hold up the rest.
 */
async function sideBySide(rows: Row[], work: (row: Row) => Promise<void>, sizeOf?: (row: Row) => Promise<number>): Promise<void> {
  const byEmployer = new Map<string, Row[]>();
  const systems = new Map<string, Row[]>();
  for (const row of rows) {
    const system = systemOf(row);
    const [groups, key] = system ? [systems, system] : [byEmployer, row.employer_id];
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const queue = [...byEmployer.values()];
  const lane = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) for (const row of group) await work(row);
  };
  const ownLanes = [...systems.values()].map(async (group) => {
    const sizes = new Map<string, number>();
    // A list that cannot be read now fails again, and is reported, when it is that site's turn.
    if (sizeOf && group.length > 1) for (const row of group) sizes.set(row.id, await sizeOf(row).catch(() => 0));
    for (const row of [...group].sort((a, b) => (sizes.get(a.id) ?? 0) - (sizes.get(b.id) ?? 0))) await work(row);
  });
  await Promise.all([...Array.from({ length: Math.min(SIDE_BY_SIDE, queue.length) }, lane), ...ownLanes]);
}

/** Everything one scan knows about one career site. */
interface SourceRun {
  context: ConnectorContext;
  connector: Connector;
  startedAt: string;
  firstScan: boolean;
  reportId: number;
  tally: Record<'listed' | 'skipped_old' | 'skipped_non_us' | 'details_fetched' | 'details_reused' | 'details_failed' | 'details_deferred' | 'new_postings' | 'closed_postings' | 'link_retries', number>;
  /** Listings and links already dealt with in this scan. */
  handled: Set<string>;
  checked: Set<number>;
}

function startRun(db: DB, scanId: number, row: Row, options: Ready, turns: HostTurns, signOfLife: () => void): SourceRun {
  const stored = toSourceConfig(row);
  const source = { ...stored, hosts: [...stored.hosts] };
  const client = options.makeClient?.(source) ?? new PoliteClient({ allowedHosts: source.hosts, userAgent: userAgent(), minDelayMs: source.minDelayMs, system: systemOf(row), turns });
  const http: HttpClient = {
    get requestCount() {
      return client.requestCount;
    },
    request(url, request) {
      signOfLife();
      return client.request(url, request);
    },
  };
  const startedAt = options.now().toISOString();
  const allowLink = (url: string) => {
    const { protocol, host } = new URL(url);
    if (protocol === 'https:' && isEmployerHost(host) && !source.hosts.includes(host)) source.hosts.push(host);
  };
  return {
    context: { source, http, today: localDate(options.now(), config.timeZone), timeZone: config.timeZone, windowDays: config.windowDays, allowLink },
    connector: connectors[source.connector]!,
    startedAt,
    firstScan: !row.first_scan_at,
    reportId: insert(db, 'source_scans', { scan_id: scanId, source_id: source.id, started_at: startedAt }),
    tally: { listed: 0, skipped_old: 0, skipped_non_us: 0, details_fetched: 0, details_reused: 0, details_failed: 0, details_deferred: 0, new_postings: 0, closed_postings: 0, link_retries: 0 },
    handled: new Set(),
    checked: new Set(),
  };
}

/** Reads what the employer's own search finds for pharmacy words. If this fails, the full read still decides how the source did. */
async function firstLook(db: DB, scanId: number, current: SourceRun, options: Ready): Promise<void> {
  try {
    const jobs = await current.connector.search!(current.context, LOOK_FOR);
    await readListed(db, scanId, current, jobs, options);
    // The full read comes back to anything this pass could not open.
    current.tally.details_failed = 0;
    current.tally.details_deferred = 0;
    await checkLinks(db, scanId, current, options);
    setMeta(db, firstLookKey(current.context.source.id, current.context.source.connector), options.now().toISOString());
  } catch (error) {
    options.log(`${current.context.source.id}: the first look did not work: ${(error as Error).message}`);
  }
}

async function readInFull(db: DB, scanId: number, current: SourceRun, options: Ready): Promise<SourceResult> {
  const { context, connector, startedAt, firstScan, reportId, tally } = current;
  const { source, http } = context;
  let status: SourceResult['status'] = 'complete';
  let reportedTotal: number | null = null;
  let error: string | null = null;
  const notes: string[] = [];

  // Known matches come first, so a site that stops answering halfway cannot hide them.
  await reclassifyStale(db, source, options);
  await checkLinks(db, scanId, current, options);
  if (!options.linksOnly) {
    try {
      const outcome = await connector.list(context);
      reportedTotal = outcome.reportedTotal;
      tally.listed = outcome.jobs.length;
      if (outcome.note) notes.push(outcome.note);
      if (!outcome.complete) status = 'partial';
      const complete = await readListed(db, scanId, current, outcome.jobs, options);
      if (!complete.finished) status = 'partial';
      if (complete.note) notes.push(complete.note);
      if (firstScan && outcome.jobs.length > 0) run(db, 'UPDATE sources SET first_scan_at = ? WHERE id = ?', startedAt, source.id);
    } catch (caught) {
      const reason = caught instanceof HttpError ? caught : new HttpError('temporary', (caught as Error).message);
      status = reason.kind === 'robots' || reason.kind === 'blocked' ? 'blocked' : 'failed';
      error = reason.message;
    }
  }

  await checkLinks(db, scanId, current, options);

  const matched = Number(one(db, `SELECT COUNT(*) AS n FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE p.source_id = ? AND c.decision = 'publish' AND p.link_state = 'open' AND p.closed_at IS NULL`, source.id)!.n);
  const inReview = Number(one(db, `SELECT COUNT(*) AS n FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE p.source_id = ? AND c.decision = 'review' AND p.closed_at IS NULL`, source.id)!.n);
  const finishedAt = options.now().toISOString();
  const note = notes.join(' ');
  update(db, 'source_scans', { ...tally, status, reported_total: reportedTotal, matched, in_review: inReview, requests: http.requestCount, coverage_note: note || null, error, finished_at: finishedAt }, 'id = ?', reportId);
  if (!options.linksOnly) {
    update(db, 'sources', { last_attempt_at: startedAt, last_status: status, last_error: error, ...(status === 'complete' || status === 'partial' ? { last_success_at: finishedAt } : {}) }, 'id = ?', source.id);
  }
  return { sourceId: source.id, status, matched, note: error ?? note };
}

async function readListed(db: DB, scanId: number, current: SourceRun, jobs: ListedJob[], options: Ready): Promise<{ finished: boolean; note: string }> {
  const { context, connector, tally, handled } = current;
  const importStartedAt = current.firstScan ? current.startedAt : null;
  const cutoff = addDays(context.today, -context.windowDays);
  const limit = options.maxDetails ?? 4000;
  // Some lists carry no dates but run newest first. After this many old jobs in a row, the rest are older still.
  const newestFirst = Boolean(context.source.options.newestFirst);
  let oldInARow = 0;
  const track = (postedOn: string | null) => { if (postedOn) oldInARow = postedOn < cutoff ? oldInARow + 1 : 0; };
  let refusals = 0;
  let stopped = '';

  for (const job of jobs) {
    if (handled.has(job.key)) continue;
    const seenAt = options.now().toISOString();
    const signature = hashOf(job.title, job.locationText);
    const known = one(db, 'SELECT * FROM listings WHERE source_id = ? AND key = ?', context.source.id, job.key);
    const note = (disposition: string, postingId: number | null = known?.posting_id ?? null) => {
      if (disposition !== 'deferred' && disposition !== 'failed') handled.add(job.key);
      run(
        db,
        `INSERT INTO listings(source_id, key, url, title, location_text, signature, disposition, posting_id, first_seen_at, last_seen_at, last_scan_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_id, key) DO UPDATE SET url = excluded.url, title = excluded.title, location_text = excluded.location_text, signature = excluded.signature,
           disposition = excluded.disposition, posting_id = excluded.posting_id, last_seen_at = excluded.last_seen_at, last_scan_id = excluded.last_scan_id`,
        context.source.id, job.key, job.url, job.title, job.locationText, signature, disposition, postingId, known?.first_seen_at ?? importStartedAt ?? seenAt, seenAt, scanId,
      );
    };

    const posting = known?.posting_id ? one(db, 'SELECT * FROM postings WHERE id = ?', known.posting_id) : undefined;
    if (posting && posting.posted_on && posting.posted_on < cutoff) {
      note('old');
      track(posting.posted_on);
      tally.skipped_old += 1;
      continue;
    }
    if (posting) {
      const decision = one(db, 'SELECT decision FROM classifications WHERE posting_id = ?', posting.id)?.decision;
      const rereadAfter = decision === 'exclude' ? config.rereadDays : 1;
      const fresh = Date.parse(seenAt) - Date.parse(posting.last_fetched_at) < rereadAfter * 86_400_000;
      // Some lists give no titles. If a better list does, the title on the page tells whether anything changed.
      const sameTitle = !known!.title && tidy(job.title) === posting.title;
      const missedRemote = HOME.test(job.locationText) && !HOME.test(`${posting.locations} ${posting.work_type_label} ${posting.title}`);
      const unchanged = known!.signature === signature || (sameTitle && !missedRemote);
      if (fresh && unchanged && !posting.closed_at) {
        run(db, 'UPDATE postings SET last_seen_at = ? WHERE id = ?', seenAt, posting.id);
        run(db, 'UPDATE posting_variants SET last_seen_at = ? WHERE posting_id = ? AND url = ?', seenAt, posting.id, job.url);
        note('read');
        track(posting.posted_on);
        tally.details_reused += 1;
        continue;
      }
    } else {
      if ((job.posted.on && job.posted.on < cutoff) || (job.posted.atLeastDaysOld ?? 0) >= context.windowDays || (newestFirst && oldInARow >= OLD_IN_A_ROW)) {
        note('old');
        tally.skipped_old += 1;
        continue;
      }
      // "3 Locations", "Home" and other unclear labels are always read in full.
      if (placeKind(job.locationText) === 'foreign') {
        note('non_us');
        tally.skipped_non_us += 1;
        continue;
      }
    }

    if (stopped || tally.details_fetched >= limit) {
      note('deferred');
      tally.details_deferred += 1;
      continue;
    }
    try {
      const raw = await connector.detail(context, job);
      refusals = 0;
      tally.details_fetched += 1;
      const saved = await savePosting(db, context, job, raw, { seenAt, importStartedAt, firstSeenAt: known?.first_seen_at, options });
      if (saved.isNew) tally.new_postings += 1;
      note(raw.posted.on && raw.posted.on < cutoff ? 'old' : 'read', saved.id);
      track(raw.posted.on);
    } catch (caught) {
      if (caught instanceof PostingGone) {
        if (posting && !posting.closed_at) {
          run(db, "UPDATE postings SET closed_at = ?, link_state = 'closed' WHERE id = ?", seenAt, posting.id);
          tally.closed_postings += 1;
        }
        note('gone');
        continue;
      }
      tally.details_failed += 1;
      note('failed');
      options.log(`${context.source.id}: could not read ${job.url}: ${(caught as Error).message}`);
      refusals += 1;
      if (caught instanceof HttpError && caught.leaveAlone) stopped = `Stopped early. ${caught.message}.`;
      else if (refusals >= 5) stopped = `Stopped after 5 failures in a row. Last problem: ${(caught as Error).message}.`;
    }
  }

  const parts = [stopped];
  if (tally.details_deferred > 0 && !stopped) parts.push(`${tally.details_deferred} descriptions wait for the next scan.`);
  if (tally.details_failed > 0 && !stopped) parts.push(`${tally.details_failed} descriptions could not be read.`);
  return { finished: tally.details_deferred === 0 && tally.details_failed === 0, note: parts.filter(Boolean).join(' ') };
}

interface SaveContext {
  seenAt: string;
  importStartedAt: string | null;
  firstSeenAt?: string;
  options: Ready;
}

export async function savePosting(db: DB, context: ConnectorContext, job: ListedJob, raw: RawPosting, save: SaveContext): Promise<{ id: number; isNew: boolean }> {
  const { source } = context;
  const url = httpsOnly(raw.url) ?? job.url;
  const key = dedupeKey(source.employerId, raw.requisitionId, url);
  const description = blocksToText(htmlToBlocks(raw.descriptionHtml));
  const title = tidy(raw.title) || tidy(job.title);
  const existing = one(db, 'SELECT * FROM postings WHERE dedupe_key = ?', key);
  const usable = (posted: Posted): Posted => (posted.on && !isPlausiblePosted(posted.on, context.today) ? UNDATED : posted);
  const incoming = usable(raw.posted.on ? raw.posted : job.posted);

  const id = transaction(db, () => {
    if (!existing) {
      const created = insert(db, 'postings', {
        employer_id: source.employerId, source_id: source.id, dedupe_key: key, requisition_id: raw.requisitionId, title, url,
        locations: JSON.stringify(unique(raw.locations)), countries: JSON.stringify(unique(raw.countries)), work_type_label: raw.workTypeLabel, employment_label: raw.employmentLabel,
        description, content_hash: '', posted_on: incoming.on, posted_basis: incoming.basis, closes_on: raw.closesOn,
        first_seen_at: save.firstSeenAt ?? save.importStartedAt ?? save.seenAt, last_seen_at: save.seenAt, last_fetched_at: save.seenAt,
        initial_import: save.importStartedAt ? 1 : 0,
      });
      addVariant(db, created, url, raw.locations, save.seenAt);
      return created;
    }
    const kept = keepOriginalDate({ on: existing.posted_on, basis: existing.posted_basis }, incoming);
    addVariant(db, existing.id, url, raw.locations, save.seenAt);
    // Copies of one requisition for several places become one job with every place listed.
    const variants = all(db, 'SELECT url, locations FROM posting_variants WHERE posting_id = ? AND last_seen_at >= ? ORDER BY url', existing.id, addDays(save.seenAt.slice(0, 10), -2));
    const main = variants.some((variant) => variant.url === existing.url) ? existing.url : url;
    update(db, 'postings', {
      title: main === url ? title : existing.title, url: main,
      description: main === url || !existing.description ? description : existing.description,
      locations: JSON.stringify(unique(variants.flatMap((variant) => parseJson<string[]>(variant.locations, [])))),
      countries: JSON.stringify(unique([...parseJson<string[]>(existing.countries, []), ...raw.countries])),
      work_type_label: raw.workTypeLabel ?? existing.work_type_label, employment_label: raw.employmentLabel ?? existing.employment_label,
      posted_on: kept.posted.on, posted_basis: kept.posted.basis, latest_posted_on: kept.refreshedOn ?? existing.latest_posted_on, closes_on: raw.closesOn,
      last_seen_at: save.seenAt, last_fetched_at: save.seenAt,
      ...(existing.closed_at && raw.open !== false ? { closed_at: null, link_state: 'unchecked' } : {}),
    }, 'id = ?', existing.id);
    return existing.id as number;
  });

  if (raw.open === false) run(db, "UPDATE postings SET closed_at = COALESCE(closed_at, ?), link_state = 'closed' WHERE id = ?", save.seenAt, id);
  const row = one(db, 'SELECT * FROM postings WHERE id = ?', id)!;
  const contentHash = hashOf(row.title, row.description, row.locations, row.countries, row.work_type_label, row.employment_label);
  const current = one(db, 'SELECT content_hash, version FROM classifications WHERE posting_id = ?', id);
  if (contentHash !== row.content_hash) run(db, 'UPDATE postings SET content_hash = ? WHERE id = ?', contentHash, id);
  if (current?.content_hash !== contentHash || current?.version !== RULES_VERSION) await classifyPosting(db, id, save.options);
  return { id, isNew: !existing };
}

function addVariant(db: DB, postingId: number, url: string, locations: string[], seenAt: string): void {
  run(db, 'INSERT INTO posting_variants(posting_id, url, locations, last_seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(posting_id, url) DO UPDATE SET locations = excluded.locations, last_seen_at = excluded.last_seen_at',
    postingId, url, JSON.stringify(unique(locations)), seenAt);
}

const unique = (values: string[]): string[] => [...new Set(values.map(tidy).filter(Boolean))];

const httpsOnly = (url: string): string | null => {
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
};

export async function classifyPosting(db: DB, id: number, options: { semantic: SemanticMatcher | null; ai: AiReader | null; now: () => Date }): Promise<Classification> {
  const row = one(db, 'SELECT p.*, s.config FROM postings p JOIN sources s ON s.id = p.source_id WHERE p.id = ?', id)!;
  const weakRemoteLabels = parseJson<any>(row.config, {}).options?.weakRemoteLabels as string[] | undefined;
  let result = await classify(
    {
      employer: employerName(db, row.employer_id), title: row.title, description: row.description,
      locations: parseJson<string[]>(row.locations, []), countries: parseJson<string[]>(row.countries, []),
      workTypeLabel: row.work_type_label, employmentLabel: row.employment_label,
    },
    { semantic: options.semantic, ai: options.ai, weakRemoteLabels },
  );
  const review = one(db, 'SELECT * FROM reviews WHERE posting_id = ? AND content_hash = ?', id, row.content_hash);
  if (review) result = applyReview(result, review);
  run(
    db,
    `INSERT INTO classifications(posting_id, content_hash, version, decision, views, degree_status, decided_by, result, classified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(posting_id) DO UPDATE SET content_hash = excluded.content_hash, version = excluded.version, decision = excluded.decision, views = excluded.views,
       degree_status = excluded.degree_status, decided_by = excluded.decided_by, result = excluded.result, classified_at = excluded.classified_at`,
    id, row.content_hash, result.version, result.decision, JSON.stringify(result.views), result.degree.status, result.decidedBy, JSON.stringify(result), options.now().toISOString(),
  );
  return result;
}

/** A reviewer can approve or reject an unclear job. They cannot publish one that has no qualifying evidence. */
export function applyReview(result: Classification, review: Row): Classification {
  if (review.outcome === 'reject') return { ...result, decision: 'exclude', views: [], reasons: [`Rejected in review${review.note ? `: ${review.note}` : ''}`], decidedBy: `reviewer:${review.reviewer}` };
  const overrides = parseJson<{ degree?: Classification['degree']['status']; views?: Classification['views']; scope?: Classification['remote']['scope'] }>(review.overrides, {});
  const views = overrides.views ?? result.views;
  if (views.length === 0 || result.evidence.qualification.length === 0) return result;
  return {
    ...result,
    decision: 'publish',
    views,
    reasons: [],
    degree: { ...result.degree, status: overrides.degree ?? result.degree.status },
    remote: { ...result.remote, status: 'remote', scope: overrides.scope ?? result.remote.scope },
    why: review.note || result.why,
    decidedBy: `reviewer:${review.reviewer}`,
  };
}

/** When the rules change, stored descriptions are judged again without asking the employer for them. */
async function reclassifyStale(db: DB, source: SourceConfig, options: Ready): Promise<void> {
  const stale = all(db, 'SELECT p.id FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id WHERE p.source_id = ? AND (c.posting_id IS NULL OR c.version <> ? OR c.content_hash <> p.content_hash)', source.id, RULES_VERSION);
  for (const row of stale) await classifyPosting(db, row.id, options);
}

/**
 * What people can already see comes first. Shown and unclear jobs are judged by the newest rules, and their links are
 * tested. A long scan can be cut off before an employer's turn comes, and its jobs would stay online untested.
 */
async function freshen(db: DB, scanId: number, sources: Row[], runOf: (row: Row) => SourceRun, options: Ready): Promise<void> {
  const old = all(db, "SELECT p.id FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE c.decision IN ('publish', 'review') AND c.version <> ? AND p.closed_at IS NULL", RULES_VERSION);
  for (const row of old) await classifyPosting(db, row.id, options);
  const before = new Date(options.now().getTime() - LINK_HOURS * 3_600_000).toISOString();
  const waiting = new Set(all(db, "SELECT DISTINCT p.source_id FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE c.decision = 'publish' AND p.closed_at IS NULL AND (p.last_verified_at IS NULL OR p.last_verified_at < ?)", before).map((row) => row.source_id));
  await sideBySide(sources.filter((row) => waiting.has(row.id)), (row) => checkLinks(db, scanId, runOf(row), options, before));
  if (old.length > 0 || waiting.size > 0) options.log(`Jobs already shown were checked first: ${old.length} judged by newer rules, links tested at ${waiting.size} career sites.`);
}

/** Opens every publishable posting again. Only links confirmed open in this pass stay in the feed. */
/** The page a link test opened holds the whole posting. If its words changed since the last read, the job is judged again right away. */
async function readAgain(db: DB, current: SourceRun, options: Ready, row: Row, html: string, seenAt: string): Promise<void> {
  const { context, connector } = current;
  if (!connector.fromPage) return;
  const job: ListedJob = { key: row.listing_key ?? row.url, url: row.url, title: row.title, locationText: row.location_text ?? '', requisitionId: row.requisition_id, posted: UNDATED };
  let raw: RawPosting;
  try {
    raw = connector.fromPage(context, html, job);
  } catch {
    // The link works. Reading the words is tried again when the employer's list is read.
    return;
  }
  const sameJob = dedupeKey(context.source.employerId, raw.requisitionId, httpsOnly(raw.url) ?? row.url) === row.dedupe_key;
  // A page that arrives half empty says nothing about the job.
  if (sameJob && blocksToText(htmlToBlocks(raw.descriptionHtml)).length > row.size / 2) await savePosting(db, context, job, raw, { seenAt, importStartedAt: null, options });
}

async function checkLinks(db: DB, scanId: number, current: SourceRun, options: Ready, before: string | null = null): Promise<void> {
  const { context, connector, tally, checked } = current;
  const cutoff = addDays(context.today, -context.windowDays);
  const rows = all(
    db,
    `SELECT p.id, p.requisition_id, p.title, p.url, p.link_state, (SELECT key FROM listings l WHERE l.posting_id = p.id AND l.url = p.url ORDER BY last_seen_at DESC LIMIT 1) AS listing_key,
       (SELECT location_text FROM listings l WHERE l.posting_id = p.id AND l.url = p.url ORDER BY last_seen_at DESC LIMIT 1) AS location_text, p.dedupe_key, length(p.description) AS size
     FROM postings p JOIN classifications c ON c.posting_id = p.id
     WHERE p.source_id = ? AND c.decision = 'publish' AND p.closed_at IS NULL AND (p.posted_on IS NULL OR p.posted_on >= ?) ${options.linksOnly ? "AND p.link_state IN ('retry', 'unchecked')" : ''}
       AND (? IS NULL OR p.last_verified_at IS NULL OR p.last_verified_at < ?)
     ORDER BY p.id`,
    context.source.id, cutoff, before, before,
  );
  for (const row of rows) {
    if (checked.has(row.id)) continue;
    checked.add(row.id);
    if (connector.namesLinks) context.allowLink?.(row.url);
    const result = await checkLink(context, connector, { requisitionId: row.requisition_id, title: row.title, url: row.url, listingKey: row.listing_key ?? row.url });
    const checkedAt = options.now().toISOString();
    insert(db, 'link_checks', { posting_id: row.id, scan_id: scanId, checked_at: checkedAt, url: result.url, final_url: result.finalUrl, http_status: result.httpStatus, state: result.state, note: result.note });
    update(db, 'postings', {
      link_state: result.state,
      ...(result.state === 'open' ? { last_verified_at: checkedAt } : {}),
      // Temporary trouble hides the job but never marks it closed.
      ...(result.state === 'closed' ? { closed_at: checkedAt } : {}),
    }, 'id = ?', row.id);
    if (result.state === 'closed') tally.closed_postings += 1;
    if (result.state === 'retry') tally.link_retries += 1;
    if (result.state === 'open' && result.page) await readAgain(db, current, options, row, result.page, checkedAt);
  }
}

function prune(db: DB, now: Date): void {
  const before = new Date(now.getTime() - config.retentionDays * 86_400_000).toISOString();
  run(db, 'UPDATE listings SET posting_id = NULL WHERE posting_id IN (SELECT id FROM postings WHERE last_seen_at < ?)', before);
  run(db, 'DELETE FROM postings WHERE last_seen_at < ?', before);
  run(db, 'DELETE FROM listings WHERE last_seen_at < ?', before);
  run(db, 'DELETE FROM link_checks WHERE checked_at < ?', before);
}

