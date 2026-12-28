import type { Classification, View } from './classify/index.ts';
import { config } from './config.ts';
import { addDays, localDate } from './dates.ts';
import { all, one, parseJson, type DB, type Row } from './db.ts';
import { INTERRUPTED, scanIsAlive } from './scan.ts';

/** One job as the app and the API show it. Missing facts stay null so the screen can say "Not stated". */
export interface JobCard {
  id: number;
  title: string;
  employer: string;
  /** The part of the employer that is hiring, when it has its own career site. */
  brand: string | null;
  employerId: string;
  requisitionId: string | null;
  url: string;
  postedOn: string | null;
  postedBasis: string;
  refreshedOn: string | null;
  closesOn: string | null;
  /** The last day is the employer's estimate, so the job may stay open longer. */
  closesEstimated?: boolean;
  firstSeenAt: string;
  initialImport: boolean;
  lastVerifiedAt: string | null;
  views: View[];
  titleSaysPharmacist: boolean;
  degree: Classification['degree'];
  license: Classification['license'];
  remote: Classification['remote'];
  employment: string[];
  pay: Classification['pay'];
  travel: Classification['travel'];
  hours: Classification['hours'];
  experience: string[];
  locations: string[];
  why: string;
  evidence: Classification['evidence'];
  decidedBy: string;
  /** Words the keyword box searches. Left out of API answers. */
  searchText?: string;
}

const toCard = (row: Row, now: Date): JobCard => {
  const result = parseJson<Classification>(row.result, null as unknown as Classification);
  // A day in the text that has passed proves nothing when the page still takes applications.
  const written = row.closes_on || !result.deadline || result.deadline.on < today(now) ? null : result.deadline;
  return {
    id: row.id, title: row.title, employer: row.employer, brand: row.brand ?? null, employerId: row.employer_id, requisitionId: row.requisition_id, url: row.url,
    postedOn: row.posted_on, postedBasis: row.posted_basis, refreshedOn: row.latest_posted_on, closesOn: row.closes_on ?? written?.on ?? null, ...(written ? { closesEstimated: written.estimated } : {}),
    firstSeenAt: row.first_seen_at, initialImport: row.initial_import === 1, lastVerifiedAt: row.last_verified_at,
    views: result.views, titleSaysPharmacist: result.titleSaysPharmacist, degree: result.degree, license: result.license,
    remote: result.remote, employment: result.employment, pay: result.pay, travel: result.travel, hours: result.hours ?? [],
    experience: result.experience, locations: parseJson<string[]>(row.locations, []), why: result.why, evidence: result.evidence, decidedBy: result.decidedBy,
    searchText: `${row.title} ${row.employer} ${row.brand ?? ''} ${row.requisition_id ?? ''} ${row.description}`,
  };
};

export const today = (now = new Date()): string => localDate(now, config.timeZone);

/**
 * Everything the public feed may show: a clear qualification, clearly remote in the U.S., and a link confirmed
 * open the last time it was tested. A link that failed its last test is left out until it passes again.
 */
export function publishedJobs(db: DB, now = new Date()): JobCard[] {
  return all(
    db,
    `SELECT p.*, e.name AS employer, json_extract(s.config, '$.brand') AS brand, c.result FROM postings p
     JOIN classifications c ON c.posting_id = p.id JOIN employers e ON e.id = p.employer_id JOIN sources s ON s.id = p.source_id
     WHERE c.decision = 'publish' AND p.link_state = 'open' AND p.closed_at IS NULL AND s.enabled = 1
       AND (p.posted_on IS NULL OR p.posted_on >= ?) AND (p.closes_on IS NULL OR p.closes_on >= ?)`,
    addDays(today(now), -config.windowDays), today(now),
  ).map((row) => toCard(row, now));
}

export const withoutSearchText = ({ searchText: _hidden, ...card }: JobCard): JobCard => card;

export interface LastScan {
  finishedAt: string | null;
  /** Set when the newest scan stopped early. The next one goes on from there. */
  cutOffAt: string | null;
  running: boolean;
  /** True when the newest data was copied by a person and the app has not scanned since. */
  byHand: boolean;
  /** Employers read in part, including those with several career sites where only some were read. */
  partial: string[];
  /** Employers whose lists could not be read at all. This is not the same as having no jobs. */
  failed: string[];
  /** Employers that have never been scanned. */
  waiting: string[];
}

export function lastScan(db: DB, now = new Date()): LastScan {
  const done = one(db, "SELECT trigger, finished_at FROM scans WHERE status LIKE 'finished%' ORDER BY id DESC LIMIT 1");
  const newest = one(db, "SELECT status, finished_at FROM scans WHERE status <> 'running' ORDER BY id DESC LIMIT 1");
  // Each employer is counted once, however many career sites it has.
  const employers = new Map<string, (string | null)[]>();
  for (const row of all(db, "SELECT e.name, s.last_status, (SELECT 1 FROM meta WHERE key = 'first_look:' || s.connector || ':' || s.id) AS looked FROM sources s JOIN employers e ON e.id = s.employer_id WHERE s.enabled = 1 ORDER BY e.name COLLATE NOCASE")) {
    // A site whose likeliest pages were opened counts as partly read, even before its full list has been.
    employers.set(row.name, [...(employers.get(row.name) ?? []), row.last_status ?? (row.looked ? 'partial' : null)]);
  }
  const groups = { partial: [] as string[], failed: [] as string[], waiting: [] as string[] };
  for (const [name, states] of employers) {
    if (states.every((state) => state === null)) groups.waiting.push(name);
    else if (states.every((state) => state === null || state === 'failed' || state === 'blocked')) groups.failed.push(name);
    else if (states.some((state) => state !== 'complete')) groups.partial.push(name);
  }
  return { finishedAt: done?.finished_at ?? null, cutOffAt: newest?.status === 'interrupted' ? newest.finished_at : null, running: scanIsAlive(db, now), byHand: done?.trigger === 'capture', ...groups };
}

/** Status of each source for the private page. "Zero matches" and "failed" are different answers. */
export function sourceStatus(db: DB): Row[] {
  return all(
    db,
    `SELECT s.id, s.employer_id, e.name AS employer, json_extract(s.config, '$.brand') AS brand, e.industry, s.connector, s.careers_url, s.method, s.enabled, s.first_scan_at, s.last_attempt_at, s.last_success_at, s.last_status, s.last_error, (SELECT value FROM meta WHERE key = 'first_look:' || s.connector || ':' || s.id) AS first_look,
       r.started_at, r.finished_at, r.reported_total, r.listed, r.skipped_old, r.skipped_non_us, r.details_fetched, r.details_reused, r.details_failed, r.details_deferred,
       r.matched, r.in_review, r.new_postings, r.closed_postings, r.link_retries, r.requests, r.coverage_note, (SELECT trigger FROM scans WHERE id = r.scan_id) AS trigger
     FROM sources s JOIN employers e ON e.id = s.employer_id
     LEFT JOIN source_scans r ON r.id = (SELECT id FROM source_scans WHERE source_id = s.id AND finished_at IS NOT NULL AND COALESCE(error, '') <> ? ORDER BY id DESC LIMIT 1)
     ORDER BY e.name COLLATE NOCASE, s.id`,
    INTERRUPTED,
  );
}

/** How many jobs of any kind were read, by the day their employer posted them. An empty day is then seen to have been looked at. */
export const readByDay = (db: DB, now = new Date()): Record<string, number> =>
  Object.fromEntries(all(db, 'SELECT posted_on, COUNT(*) AS n FROM postings WHERE posted_on >= ? GROUP BY posted_on ORDER BY posted_on', addDays(today(now), -config.windowDays)).map((row) => [row.posted_on, row.n]));

/** The posting day of the newest job in the feed. */
export const newestOn = (jobs: JobCard[]): string | null => jobs.map((job) => job.postedOn).filter((day): day is string => day !== null).sort().at(-1) ?? null;

/** How many jobs the feed holds without any filter, for the last 30 days. */
export const monthTotal = (jobs: JobCard[]): number => jobs.filter((job) => job.postedOn).length;

export function reviewQueue(db: DB): Row[] {
  return all(
    db,
    `SELECT p.id, p.title, p.url, p.requisition_id, p.posted_on, p.locations, e.name AS employer, c.result FROM postings p
     JOIN classifications c ON c.posting_id = p.id JOIN employers e ON e.id = p.employer_id
     WHERE c.decision = 'review' AND p.closed_at IS NULL AND (p.posted_on IS NULL OR p.posted_on >= ?) ORDER BY c.result LIKE '%"Similar meaning"%', p.posted_on DESC, p.id DESC`,
    addDays(today(), -config.windowDays),
  ).map((row) => ({ ...row, locations: parseJson(row.locations, []), result: parseJson(row.result, null) }));
}
