import { pathToFileURL } from 'node:url';
import { config } from './config.ts';
import { all, one, openDb, stopOnSignal, type DB, type Row } from './db.ts';
import { loadRegistry, syncRegistry } from './registry.ts';
import { scan, ScanBusy, scanIsAlive } from './scan.ts';

const MINUTE = 60_000;
const RETRY_AFTER = 30 * MINUTE;
const RETRIES_PER_CYCLE = 3;

/** Decides what is due. Kept separate from the clock so it can be tested. */
export function whatIsDue(db: DB, now: Date, retries: number): { kind: 'scan' } | { kind: 'retry'; sources: string[]; links: string[] } | null {
  const last = one(db, "SELECT started_at, status FROM scans WHERE trigger IN ('schedule', 'manual', 'cli') ORDER BY id DESC LIMIT 1");
  // A restart can cut a scan off. The next one picks up where it stopped, because what was read is kept.
  if (last?.status === 'running') return scanIsAlive(db, now) ? null : { kind: 'scan' };
  if (last?.status === 'interrupted') return { kind: 'scan' };
  if (!last || now.getTime() - Date.parse(last.started_at) >= config.scanIntervalHours * 60 * MINUTE) return { kind: 'scan' };
  const latest = one(db, 'SELECT finished_at FROM scans WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1');
  if (retries >= RETRIES_PER_CYCLE || !latest || now.getTime() - Date.parse(latest.finished_at) < RETRY_AFTER) return null;
  const sources = all(db, "SELECT id FROM sources WHERE enabled = 1 AND last_status = 'failed'").map((row) => row.id as string);
  // Links that failed for now, and jobs a person approved while a scan was running. Both stay hidden until their link passes.
  const links = all(
    db,
    `SELECT DISTINCT p.source_id AS id FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id
     WHERE p.closed_at IS NULL AND (p.link_state = 'retry' OR (p.link_state = 'unchecked' AND c.decision = 'publish'))`,
  ).map((row) => row.id as string).filter((id) => !sources.includes(id));
  return sources.length + links.length > 0 ? { kind: 'retry', sources, links } : null;
}

/**
 * For starts that come at odd times, as on GitHub, which gives about three a day. One that is an hour early is used.
 * After a long gap, so is one that comes three hours after the last search. Two searches in a row still take
 * about as long as two waits of six hours.
 */
export function shouldSearch(db: DB, now: Date): boolean {
  if (whatIsDue(db, now, 0)?.kind === 'scan') return true;
  const scans = all(db, "SELECT started_at, finished_at, status FROM scans WHERE trigger IN ('schedule', 'manual', 'cli') ORDER BY id DESC LIMIT 20");
  if (scans[0]?.status === 'running') return false;
  // One that was cut off and went on right away is one search, which began with the first part.
  const goesOn = (scan: Row, earlier?: Row) => earlier?.status === 'interrupted' && Date.parse(scan.started_at) - Date.parse(earlier.finished_at ?? earlier.started_at) < RETRY_AFTER;
  const [last, before = Infinity] = scans.filter((scan, index) => !goesOn(scan, scans[index + 1])).map((scan) => (now.getTime() - Date.parse(scan.started_at)) / (60 * MINUTE));
  const wait = config.scanIntervalHours;
  return last !== undefined && (last >= wait - 1 || (last >= wait / 2 && before >= 2 * wait - 1));
}

export function startWorker(db: DB, log: (message: string) => void = console.log): () => void {
  let retries = 0;
  let stopped = false;
  let timer: NodeJS.Timeout;
  const tick = async () => {
    try {
      const due = whatIsDue(db, new Date(), retries);
      if (due?.kind === 'scan') {
        retries = 0;
        syncRegistry(db, loadRegistry());
        await scan(db, { trigger: 'schedule', log });
      } else if (due?.kind === 'retry') {
        retries += 1;
        if (due.sources.length > 0) await scan(db, { trigger: 'retry', sourceIds: due.sources, log });
        if (due.links.length > 0) await scan(db, { trigger: 'retry', sourceIds: due.links, linksOnly: true, log });
      }
    } catch (error) {
      if (!(error instanceof ScanBusy)) log(`Scan failed: ${(error as Error).stack}`);
    }
    if (!stopped) timer = setTimeout(tick, MINUTE);
  };
  timer = setTimeout(tick, 1000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  stopOnSignal(db);
  syncRegistry(db, loadRegistry());
  console.log(`Worker started. Scans run every ${config.scanIntervalHours} hours.`);
  startWorker(db);
}
