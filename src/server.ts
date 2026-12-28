import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyFilters, fromParams, summarize } from '../web/filter.js';
import { createAiReader } from './classify/ai.ts';
import { loadSemanticMatcher } from './classify/semantic.ts';
import { config, ROOT } from './config.ts';
import { all, insert, one, openDb, run, stopOnSignal, type DB } from './db.ts';
import { lastScan, monthTotal, newestOn, publishedJobs, readByDay, reviewQueue, sourceStatus, today, withoutSearchText } from './feed.ts';
import { checkRegistry, loadRegistry, saveRegistry, syncRegistry, type Registry } from './registry.ts';
import { classifyPosting, scan, ScanBusy, scanIsAlive } from './scan.ts';
import { startWorker } from './worker.ts';

const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/status': ['status.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/status.js': ['status.js', 'text/javascript; charset=utf-8'],
  '/filter.js': ['filter.js', 'text/javascript; charset=utf-8'],
  '/view.js': ['view.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/icons/maskable-512.png': ['icons/maskable-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['icons/apple-touch-icon.png', 'image/png'],
  '/icons/icon.svg': ['icons/icon.svg', 'image/svg+xml'],
  '/fonts/text.woff2': ['fonts/text.woff2', 'font/woff2'],
};

const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const digest = (text: string) => createHash('sha256').update(text).digest();
const sessionValue = () => createHash('sha256').update(`scout-session:${config.adminToken}`).digest('hex');
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function isOwner(request: IncomingMessage): boolean {
  if (!config.adminToken) {
    // With no password set, private pages answer only to this computer.
    const address = request.socket.remoteAddress ?? '';
    const local = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
    return local && !request.headers['x-forwarded-for'] && !request.headers.forwarded;
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1];
  if (bearer && same(bearer, config.adminToken)) return true;
  const cookie = /(?:^|;\s*)scout_owner=([a-f0-9]{64})/.exec(request.headers.cookie ?? '')?.[1];
  return Boolean(cookie && same(cookie, sessionValue()));
}

/** Wrong passwords in the last 15 minutes. Counted by address and in total, because a visitor can fake an address. */
const TRIES = { perAddress: 8, inTotal: 100, wait: 15 * 60_000 };
let wrong = { until: 0, total: 0, by: new Map<string, number>() };

async function readBody(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 512_000) throw new ApiError(413, 'That is too large');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'The request was not readable');
  }
}

export function createApp(db: DB, log: (message: string) => void = console.log): Server {
  const files = new Map(Object.entries(FILES).map(([path, [file, type]]) => {
    const body = readFileSync(join(ROOT, 'web', file));
    return [path, { body, type, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"` }];
  }));

  const send = (response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
    response.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    response.end(JSON.stringify(value));
  };

  const api = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> => {
    const { pathname, searchParams } = url;
    const method = request.method ?? 'GET';

    if (method === 'GET' && pathname === '/api/jobs') {
      const now = new Date();
      const filters = fromParams(searchParams);
      const jobs = applyFilters(publishedJobs(db, now), filters, today(now));
      return send(response, 200, { today: today(now), filters, summary: summarize(jobs), jobs: jobs.map(withoutSearchText) });
    }
    if (method === 'GET' && pathname === '/api/meta') {
      const jobs = publishedJobs(db);
      return send(response, 200, {
        today: today(), timeZone: config.timeZone, lastScan: lastScan(db), monthTotal: monthTotal(jobs), newestOn: newestOn(jobs), readByDay: readByDay(db), scanIntervalHours: config.scanIntervalHours, owner: isOwner(request),
        employers: all(db, 'SELECT DISTINCT e.name FROM sources s JOIN employers e ON e.id = s.employer_id WHERE s.enabled = 1 ORDER BY e.name COLLATE NOCASE').map((row) => row.name),
      });
    }
    if (!pathname.startsWith('/api/owner/')) throw new ApiError(404, 'There is nothing at this address');

    if (method !== 'GET') {
      // Changes are only accepted from the app's own pages or a tool that sends the password itself.
      const origin = request.headers.origin;
      if (origin && new URL(origin).host !== request.headers.host) throw new ApiError(403, 'This request came from another site');
    }
    if (method === 'POST' && pathname === '/api/owner/sign-in') {
      // Behind a host's proxy every visitor shares one address, so count tries by the address the proxy reports.
      const who = String(request.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() || request.socket.remoteAddress || 'unknown';
      if (wrong.until <= Date.now()) wrong = { until: Date.now() + TRIES.wait, total: 0, by: new Map() };
      const tries = wrong.by.get(who) ?? 0;
      if (tries >= TRIES.perAddress || wrong.total >= TRIES.inTotal) throw new ApiError(429, 'Too many tries. Wait 15 minutes, then try again');
      const body = await readBody(request);
      if (!config.adminToken || typeof body.password !== 'string' || !same(body.password, config.adminToken)) {
        wrong.total += 1;
        wrong.by.set(who, tries + 1);
        throw new ApiError(401, 'That password is not right');
      }
      wrong.by.delete(who);
      const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(response, 200, { ok: true }, { 'set-cookie': `scout_owner=${sessionValue()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
    }
    if (!isOwner(request)) throw new ApiError(401, 'Sign in to see this page');

    if (method === 'GET' && pathname === '/api/owner/status') {
      return send(response, 200, {
        sources: sourceStatus(db), review: reviewQueue(db), scan: lastScan(db),
        aiReview: Boolean(config.anthropicKey),
        recentScans: all(db, 'SELECT id, trigger, started_at, finished_at, status FROM scans ORDER BY id DESC LIMIT 10'),
        linkProblems: all(db, `SELECT p.title, p.url, e.name AS employer, l.state, l.note, l.checked_at FROM link_checks l JOIN postings p ON p.id = l.posting_id JOIN employers e ON e.id = p.employer_id
          WHERE l.state <> 'open' AND l.id = (SELECT MAX(id) FROM link_checks WHERE posting_id = p.id) ORDER BY l.id DESC LIMIT 50`),
      });
    }
    if (method === 'POST' && pathname === '/api/owner/scan') {
      const body = await readBody(request);
      if (scanIsAlive(db, new Date())) throw new ApiError(409, 'A scan is already running');
      const sourceIds = Array.isArray(body.sourceIds) ? body.sourceIds.filter((id: unknown) => typeof id === 'string') : undefined;
      syncRegistry(db, loadRegistry());
      scan(db, { trigger: 'manual', sourceIds, log }).catch((error) => { if (!(error instanceof ScanBusy)) log(`Scan failed: ${error.stack}`); });
      return send(response, 202, { started: true });
    }
    if (method === 'GET' && pathname === '/api/owner/registry') return send(response, 200, loadRegistry());
    if (method === 'PUT' && pathname === '/api/owner/registry') {
      const next = (await readBody(request)) as Registry;
      const problems = checkRegistry(next);
      if (problems.length > 0) throw new ApiError(422, problems.join('. '));
      saveRegistry(next);
      syncRegistry(db, next);
      return send(response, 200, { ok: true });
    }
    const review = /^\/api\/owner\/review\/(\d+)$/.exec(pathname);
    if (method === 'POST' && review) {
      const id = Number(review[1]);
      const posting = one(db, 'SELECT id, content_hash FROM postings WHERE id = ?', id);
      if (!posting) throw new ApiError(404, 'That job is no longer here');
      const body = await readBody(request);
      if (!['approve', 'reject'].includes(body.outcome)) throw new ApiError(400, 'Choose approve or reject');
      const overrides: Record<string, unknown> = {};
      if (['Required', 'Accepted', 'Preferred', 'Unspecified'].includes(body.degree)) overrides.degree = body.degree;
      if (Array.isArray(body.views)) overrides.views = body.views.filter((view: unknown) => ['pharmacist', 'hidden', 'eligible'].includes(String(view)));
      run(db, 'DELETE FROM reviews WHERE posting_id = ?', id);
      insert(db, 'reviews', { posting_id: id, content_hash: posting.content_hash, outcome: body.outcome, overrides: JSON.stringify(overrides), reviewer: 'owner', note: String(body.note ?? '').slice(0, 500) || null, reviewed_at: new Date().toISOString() });
      const result = await classifyPosting(db, id, { semantic: await loadSemanticMatcher(), ai: createAiReader(db), now: () => new Date() });
      // An approved job still has to pass the link test before it is shown.
      const source = one(db, 'SELECT source_id FROM postings WHERE id = ?', id)!.source_id;
      if (result.decision === 'publish') scan(db, { trigger: 'retry', sourceIds: [source], linksOnly: true, log }).catch(() => {});
      return send(response, 200, { decision: result.decision, reasons: result.reasons });
    }
    throw new ApiError(404, 'There is nothing at this address');
  };

  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://local');
    const work = async () => {
      if (url.pathname === '/healthz') return send(response, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return api(request, response, url);
      const file = files.get(url.pathname);
      if (!file || !['GET', 'HEAD'].includes(request.method ?? '')) throw new ApiError(404, 'There is nothing at this address');
      if (request.headers['if-none-match'] === file.etag) {
        response.writeHead(304, HEADERS);
        return response.end();
      }
      response.writeHead(200, { ...HEADERS, 'content-type': file.type, etag: file.etag, 'cache-control': url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/') ? 'public, max-age=604800' : 'no-cache' });
      return response.end(request.method === 'HEAD' ? undefined : file.body);
    };
    work().catch((error: Error) => {
      const status = error instanceof ApiError ? error.status : 500;
      if (status === 500) log(`Request failed: ${error.stack}`);
      if (!response.headersSent) send(response, status, { error: status === 500 ? 'Something went wrong here. Try again in a minute' : error.message });
      else response.end();
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  stopOnSignal(db);
  syncRegistry(db, loadRegistry());
  const server = createApp(db);
  server.listen(config.port, () => {
    console.log(`PharmD Scout is running at http://localhost:${config.port}`);
    console.log(config.adminToken ? 'Private pages need your ADMIN_TOKEN password.' : 'No ADMIN_TOKEN is set, so private pages open only on this computer.');
  });
  if (config.runWorker) startWorker(db);
}
