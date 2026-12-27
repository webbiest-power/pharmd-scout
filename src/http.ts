import { ALLOW_ALL, parseRobots, type Robots } from './robots.ts';

export type HttpErrorKind = 'robots' | 'blocked' | 'temporary' | 'not_allowed_host' | 'too_large';

export class HttpError extends Error {
  kind: HttpErrorKind;
  status: number | null;
  /** The site has asked to be left alone, so nothing else is requested from it in this scan. */
  leaveAlone = false;
  constructor(kind: HttpErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = 'HttpError';
    this.kind = kind;
    this.status = status;
  }
}

export interface HttpResponse {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string;
  text: string;
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  json?: unknown;
  accept?: string;
  maxBytes?: number;
}

export interface HttpClient {
  request(url: string, options?: RequestOptions): Promise<HttpResponse>;
  readonly requestCount: number;
}

/** Employers that use the same hiring system share its host, so they take turns there. */
export interface HostTurns {
  nextSlot: Map<string, number>;
  robots: Map<string, Promise<Robots>>;
  last: Map<string, Promise<void>>;
  /** Hosts that asked for proof of being human. They are left alone for the rest of the scan. */
  guarded: Set<string>;
  /** How often each site, or group of sites, refused in a row. */
  refusals: Map<string, number>;
}
export const hostTurns = (): HostTurns => ({ nextSlot: new Map(), robots: new Map(), last: new Map(), guarded: new Set(), refusals: new Map() });
/** After this many refusals in a row, a site and the sites it shares a system with are left alone until the next scan. */
const REFUSALS = 5;

/** "cigna.wd5.myworkdayjobs.com" belongs to "myworkdayjobs.com", a hiring system many employers share. */
const systemOf = (host: string): string => host.split('.').slice(-2).join('.');
/** When this many employers on one system ask for proof, the rest of that system is not tried. */
const GUARDED_SYSTEM = 3;

export interface PoliteOptions {
  /** Only these hosts may be contacted. A posting that sends us elsewhere is refused, not followed. */
  allowedHosts: string[];
  userAgent: string;
  minDelayMs?: number;
  timeoutMs?: number;
  attempts?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  turns?: HostTurns;
  /** Career sites run by the same company share one queue and one pace, because it counts their visitors together. */
  system?: string;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const hostAllowed = (host: string, allowed: string[]): boolean =>
  allowed.some((entry) => (entry.startsWith('*.') ? host.endsWith(entry.slice(1)) : host === entry));

/**
 * One client per employer source. It obeys robots.txt, sends each host one request at a time with a pause
 * in between, honors Retry-After, and never retries a refusal.
 */
export class PoliteClient implements HttpClient {
  requestCount = 0;
  #options: Required<PoliteOptions>;
  #turns: HostTurns;

  constructor(options: PoliteOptions) {
    this.#options = {
      minDelayMs: 700,
      timeoutMs: 30_000,
      attempts: 3,
      fetchImpl: fetch,
      sleep: wait,
      now: Date.now,
      turns: hostTurns(),
      system: '',
      ...options,
    };
    this.#turns = this.#options.turns;
  }

  async request(url: string, options: RequestOptions = {}): Promise<HttpResponse> {
    let current = url;
    for (let hop = 0; hop <= 5; hop += 1) {
      const target = this.#check(current);
      const robots = await this.#robotsFor(target.origin);
      if (!robots.allows(target.pathname + target.search)) {
        throw new HttpError('robots', `robots.txt asks scanners not to open ${target.host}${target.pathname}`);
      }
      const response = await this.#attempt(target, options, robots);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        current = new URL(location, target).toString();
        continue;
      }
      return {
        requestedUrl: url,
        finalUrl: target.toString(),
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        text: await this.#read(response, options.maxBytes ?? 8_000_000),
      };
    }
    throw new HttpError('temporary', `Too many redirects from ${url}`);
  }

  #check(url: string): URL {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !hostAllowed(target.host, this.#options.allowedHosts)) {
      throw new HttpError('not_allowed_host', `Refused to leave the employer's approved sites for ${target.origin}`);
    }
    return target;
  }

  async #robotsFor(origin: string): Promise<Robots> {
    let pending = this.#turns.robots.get(origin);
    if (!pending) {
      pending = (async () => {
        const response = await this.#attempt(new URL('/robots.txt', origin), {}, ALLOW_ALL);
        if (response.status >= 200 && response.status < 300) {
          return parseRobots(await this.#read(response, 512_000), this.#options.userAgent);
        }
        await response.body?.cancel();
        // RFC 9309: a missing file allows everything. A server error means wait, not go ahead.
        if (response.status >= 500) throw new HttpError('temporary', `Could not read robots.txt at ${origin}`, response.status);
        return ALLOW_ALL;
      })();
      this.#turns.robots.set(origin, pending);
      pending.catch(() => this.#turns.robots.delete(origin));
    }
    return pending;
  }

  async #attempt(target: URL, options: RequestOptions, robots: Robots): Promise<Response> {
    const { attempts, fetchImpl, sleep, timeoutMs, userAgent } = this.#options;
    let lastError: HttpError | null = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const done = await this.#waitForTurn(target.host, robots);
      const guarded = this.#guard(target.host);
      if (guarded) {
        done();
        throw guarded;
      }
      this.requestCount += 1;
      try {
        let response: Response;
        try {
          response = await fetchImpl(target, {
            method: options.method ?? 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
              'user-agent': userAgent,
              accept: options.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'accept-language': 'en-US,en;q=0.9',
              ...(options.json === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
          });
        } finally {
          done();
        }
        // "Prove you are human" is a no. It is never retried or worked around.
        if (response.headers.get('cf-mitigated') === 'challenge') {
          await response.body?.cancel();
          this.#turns.guarded.add(target.host);
          throw this.#guard(target.host)!;
        }
        const { refusals } = this.#turns;
        const queue = this.#queue(target.host);
        if (response.status === 403 || response.status === 429) refusals.set(queue, (refusals.get(queue) ?? 0) + 1);
        else if (response.ok) refusals.delete(queue);
        if (response.status !== 429 && response.status < 500) return response;
        await response.body?.cancel();
        lastError = new HttpError('temporary', `${target.host} answered ${response.status}`, response.status);
        const retryAfter = Number(response.headers.get('retry-after'));
        if (retryAfter > 120) break;
        const pause = retryAfter > 0 ? retryAfter * 1000 : 1500 * 2 ** (attempt - 1);
        // When a host asks for a break, every employer on that host waits, not only this one.
        this.#turns.nextSlot.set(queue, Math.max(this.#turns.nextSlot.get(queue) ?? 0, this.#options.now() + pause));
        if (attempt < attempts) await sleep(pause);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const { reason, final } = whyUnreachable(target.host, error);
        lastError = new HttpError('temporary', reason);
        if (final) break;
        if (attempt < attempts) await sleep(1000 * 2 ** (attempt - 1));
      }
    }
    throw lastError ?? new HttpError('temporary', `Could not reach ${target.host}`);
  }

  #queue(host: string): string {
    return this.#options.system || host;
  }

  #guard(host: string): HttpError | null {
    const { guarded, refusals } = this.#turns;
    const system = systemOf(host);
    const others = [...guarded].filter((name) => systemOf(name) === system).length;
    const reason = guarded.has(host) ? `${host} asks visitors to prove they are human, so the app leaves it alone`
      : others >= GUARDED_SYSTEM ? `Other sites on ${system} ask visitors to prove they are human, so this one was not tried`
      : (refusals.get(this.#queue(host)) ?? 0) >= REFUSALS ? `${host} stopped answering the app${this.#options.system ? ', like other sites of the same kind' : ''}. It is left alone until the next scan`
      : null;
    return reason ? Object.assign(new HttpError('blocked', reason), { leaveAlone: true }) : null;
  }

  /** Waits until the request before this one has been answered and the pause is over. Call the result when answered. */
  async #waitForTurn(host: string, robots: Robots): Promise<() => void> {
    const { minDelayMs, now, sleep } = this.#options;
    const { nextSlot, last } = this.#turns;
    let done!: () => void;
    const mine = new Promise<void>((resolve) => { done = resolve; });
    const queue = this.#queue(host);
    const before = last.get(queue);
    last.set(queue, mine);
    await before;
    const start = Math.max(now(), nextSlot.get(queue) ?? 0);
    nextSlot.set(queue, start + Math.max(minDelayMs, (robots.crawlDelaySeconds ?? 0) * 1000));
    if (start > now()) await sleep(start - now());
    return done;
  }

  async #read(response: Response, maxBytes: number): Promise<string> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new HttpError('too_large', `Response from ${response.url} is larger than ${maxBytes} bytes`);
        chunks.push(chunk);
      }
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}

/** Explains a failed connection in words the status page can show. `final` means trying again right away is pointless. */
export function whyUnreachable(host: string, error: unknown): { reason: string; final: boolean } {
  type Failure = { code?: unknown; message?: string; cause?: unknown };
  const chain: Failure[] = [];
  for (let at = error as Failure | undefined; at && chain.length < 6; at = at.cause as Failure | undefined) chain.push(at);
  const all = chain.map(({ code, message }) => `${code ?? ''} ${message ?? ''}`).join(' | ');
  const proxy = /proxy response \((\d+)\)/i.exec(all)?.[1];
  if (proxy === '403' || proxy === '405' || proxy === '407') return { reason: `The network this app runs on does not allow connections to ${host}`, final: true };
  if (proxy) return { reason: `The network's proxy could not reach ${host} (${proxy})`, final: false };
  if (/ENOTFOUND|EAI_AGAIN/.test(all)) return { reason: `Could not find ${host}. The app may be offline, or the address may have changed`, final: false };
  if (/timeout|timed out/i.test(all)) return { reason: `${host} did not answer in time`, final: false };
  return { reason: `Could not reach ${host}: ${chain.at(-1)?.message ?? 'no reason given'}`, final: false };
}

/** Turns a refusal into an error the scan can record. 404 and 410 are left to the caller. */
export function expectOk(response: HttpResponse, what: string): HttpResponse {
  if (response.status >= 200 && response.status < 300) return response;
  if (response.status === 401 || response.status === 403) {
    throw new HttpError('blocked', `${what} refused access (${response.status})`, response.status);
  }
  throw new HttpError('temporary', `${what} answered ${response.status}`, response.status);
}

export function parseJsonBody<T>(response: HttpResponse, what: string): T {
  try {
    return JSON.parse(response.text) as T;
  } catch {
    throw new HttpError('temporary', `${what} did not return readable data`, response.status);
  }
}
