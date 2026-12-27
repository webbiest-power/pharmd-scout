import { openDb, type DB } from '../src/db.ts';
import type { SourceConfig } from '../src/connectors/types.ts';
import { PoliteClient } from '../src/http.ts';
import { syncRegistry, type Registry } from '../src/registry.ts';
import { scan, type ScanOptions } from '../src/scan.ts';
import { publishedJobs } from '../src/feed.ts';

/** Made-up employers and jobs used only by the tests. They are built in memory and never touch a real database. */
export const HOST = 'example-employer.wd1.myworkdayjobs.com';

export const TEST_REGISTRY: Registry = {
  employers: [
    {
      id: 'testco', name: 'Test Company', enabled: true,
      sources: [{ id: 'testco-workday', connector: 'workday', careersUrl: 'https://careers.example.org/', method: 'test', hosts: [HOST], options: { host: HOST, tenant: 'testco', site: 'Careers' } }],
    },
  ],
};

export interface FakeJob {
  req: string;
  title: string;
  description: string;
  path?: string;
  startDate?: string;
  location?: string;
  additional?: string[];
  country?: string;
  remoteType?: string | null;
  timeType?: string;
  category?: string;
  open?: boolean;
  gone?: boolean;
  redirectTo?: string;
  pageHtml?: string;
}

export const PHARMD_REQUIRED = '<p><b>Minimum Qualifications</b></p><ul><li>Doctor of Pharmacy (PharmD) required</li><li>3 years of managed care experience</li></ul><p>This is a fully remote position open to candidates anywhere in the United States.</p>';

/** Behaves like a Workday career site, including its habits that trip up scanners. */
export class FakeWorkday {
  jobs: FakeJob[];
  cap: number;
  today: string;
  requests: { method: string; path: string; search?: string }[] = [];
  /** Return a response to break a request on purpose. */
  fail: (path: string, method: string) => Response | Error | null = () => null;
  robots = 'User-agent: *\nAllow: /Careers/\nDisallow: /refreshFacet/';

  constructor(jobs: FakeJob[], options: { cap?: number; today?: string } = {}) {
    this.jobs = jobs;
    this.cap = options.cap ?? 2000;
    this.today = options.today ?? '2026-12-27';
  }

  pathOf(job: FakeJob): string {
    return job.path ?? `/job/Remote/${job.title.replace(/[^A-Za-z0-9]+/g, '-')}_${job.req}`;
  }

  label(job: FakeJob): string {
    const days = Math.round((Date.parse(this.today) - Date.parse(job.startDate ?? this.today)) / 86_400_000);
    return days <= 0 ? 'Posted Today' : days === 1 ? 'Posted Yesterday' : days > 30 ? 'Posted 30+ Days Ago' : `Posted ${days} Days Ago`;
  }

  fetch = async (input: URL | string | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const search = method === 'POST' ? String((JSON.parse(String(init.body)) as { searchText?: string }).searchText ?? '') : undefined;
    this.requests.push({ method, path: url.pathname, ...(search ? { search } : {}) });
    const broken = this.fail(url.pathname, method);
    if (broken instanceof Error) throw broken;
    if (broken) return broken;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/robots.txt') return new Response(this.robots);

    const api = '/wday/cxs/testco/Careers';
    const visible = this.jobs.filter((job) => !job.gone).sort((a, b) => (b.startDate ?? this.today).localeCompare(a.startDate ?? this.today));
    if (url.pathname === `${api}/jobs`) {
      const body = JSON.parse(String(init.body)) as { offset: number; limit: number; appliedFacets: Record<string, string[]> };
      const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const matching = visible
        .filter((job) => Object.entries(body.appliedFacets).every(([, values]) => values.includes(job.category ?? 'other')))
        .filter((job) => words.every((word) => `${job.title} ${job.description} ${job.location ?? 'Remote - US'}`.toLowerCase().includes(word)));
      // A search answers best match first, so old jobs can come before new ones.
      if (words.length > 0) matching.reverse();
      const reachable = matching.slice(0, this.cap);
      const counts = new Map<string, number>();
      for (const job of matching) counts.set(job.category ?? 'other', (counts.get(job.category ?? 'other') ?? 0) + 1);
      return json({
        // Like the real thing: capped, and only trustworthy on the first page.
        total: body.offset === 0 ? Math.min(matching.length, this.cap) : 0,
        jobPostings: reachable.slice(body.offset, body.offset + body.limit).map((job) => ({
          title: job.title, externalPath: this.pathOf(job), locationsText: job.additional ? `${job.additional.length + 1} Locations` : job.location ?? 'Remote - US', postedOn: this.label(job), bulletFields: [job.req],
        })),
        facets: [{ facetParameter: 'jobFamilyGroup', values: [...counts].map(([id, count]) => ({ id, descriptor: id, count })) }],
      });
    }
    const find = (path: string) => this.jobs.find((job) => this.pathOf(job) === decodeURIComponent(path));
    if (url.pathname.startsWith(`${api}/job/`)) {
      const job = find(url.pathname.slice(api.length));
      if (!job || job.gone) return json({ errorCode: 'S21', httpStatus: 404 }, 404);
      return json({
        jobPostingInfo: {
          title: job.title, jobDescription: job.description, location: job.location ?? 'Remote - US', additionalLocations: job.additional, startDate: job.startDate ?? this.today, postedOn: this.label(job),
          timeType: job.timeType ?? 'Full time', remoteType: job.remoteType ?? undefined, jobReqId: job.req, posted: job.open !== false, canApply: job.open !== false,
          country: { descriptor: job.country ?? 'United States of America' }, externalUrl: `https://${HOST}/Careers${this.pathOf(job)}`,
        },
      });
    }
    if (url.pathname.startsWith('/Careers')) {
      const job = find(url.pathname.slice('/Careers'.length));
      if (job?.redirectTo) return new Response(null, { status: 302, headers: { location: job.redirectTo } });
      if (job?.pageHtml) return new Response(job.pageHtml);
      return new Response(`<html><head><title>${job?.title ?? 'Careers'}</title></head><body><h1>${job?.title ?? 'Search for Jobs'}</h1><a>Apply</a></body></html>`);
    }
    return new Response('not found', { status: 404 });
  };

  client(source: SourceConfig): PoliteClient {
    return new PoliteClient({ allowedHosts: source.hosts, userAgent: 'PharmDScout/test', minDelayMs: 0, attempts: 2, fetchImpl: this.fetch as typeof fetch, sleep: async () => {} });
  }
}

export function testDb(registry: Registry = TEST_REGISTRY): DB {
  const db = openDb(':memory:');
  syncRegistry(db, registry);
  return db;
}

export const at = (iso: string) => () => new Date(iso);

export const runScan = (db: DB, site: FakeWorkday, when = '2026-12-27T15:00:00Z', extra: Partial<ScanOptions> = {}) =>
  scan(db, { trigger: 'cli', now: at(when), makeClient: (source) => site.client(source), semantic: null, ai: null, ...extra });

export const feedAt = (db: DB, when = '2026-12-27T15:00:00Z') => publishedJobs(db, new Date(when));
