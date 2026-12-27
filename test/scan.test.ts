import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { all, one, run } from '../src/db.ts';
import { lastScan, sourceStatus } from '../src/feed.ts';
import { hostTurns, PoliteClient } from '../src/http.ts';
import { scan } from '../src/scan.ts';
import { applyFilters } from '../web/filter.js';
import { at, feedAt, FakeWorkday, HOST, PHARMD_REQUIRED, runScan, testDb, type FakeJob } from './helpers.ts';

const job = (req: string, extra: Partial<FakeJob> = {}): FakeJob => ({ req, title: 'Clinical Program Manager', description: PHARMD_REQUIRED, startDate: '2026-12-23', ...extra });
const latest = (db: any) => one(db, 'SELECT * FROM source_scans ORDER BY id DESC LIMIT 1')!;

describe('reading an employer’s whole list', () => {
  test('follows every page even though later pages report a total of 0', async () => {
    const site = new FakeWorkday(Array.from({ length: 65 }, (_, i) => job(`R-${1000 + i}`)));
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).listed, 65);
    assert.equal(latest(db).status, 'complete');
    assert.equal(feedAt(db).length, 65);
  });

  test('splits a list that is over the site’s result limit', async () => {
    const jobs = Array.from({ length: 90 }, (_, i) => job(`R-${2000 + i}`, { category: ['pharmacy', 'nursing', 'technology'][i % 3] }));
    const db = testDb();
    await runScan(db, new FakeWorkday(jobs, { cap: 40 }), undefined, { });
    // The connector only learns the real limit from its settings.
    const limited = testDb({ employers: [{ id: 'testco', name: 'Test Company', sources: [{ id: 'testco-workday', connector: 'workday', careersUrl: 'https://careers.example.org/', method: 'test', hosts: [HOST], options: { host: HOST, tenant: 'testco', site: 'Careers', resultCap: 40 } }] }] });
    await runScan(limited, new FakeWorkday(jobs, { cap: 40 }));
    assert.equal(latest(limited).listed, 90);
    assert.equal(latest(limited).status, 'complete');
    assert.match(latest(limited).coverage_note, /read in 3 parts/);
  });

  test('says partial when a limit cannot be worked around', async () => {
    const db = testDb({ employers: [{ id: 'testco', name: 'Test Company', sources: [{ id: 'testco-workday', connector: 'workday', careersUrl: 'https://careers.example.org/', method: 'test', hosts: [HOST], options: { host: HOST, tenant: 'testco', site: 'Careers', resultCap: 40 } }] }] });
    await runScan(db, new FakeWorkday(Array.from({ length: 60 }, (_, i) => job(`R-${i + 100}`)), { cap: 40 }));
    assert.equal(latest(db).status, 'partial');
  });

  test('stops once the rest of the list is older than 30 days, and never opens old jobs', async () => {
    const jobs = [job('R-1'), ...Array.from({ length: 80 }, (_, i) => job(`R-${500 + i}`, { startDate: '2026-10-01' }))];
    const site = new FakeWorkday(jobs);
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).details_fetched, 1);
    assert.ok(site.requests.filter((request) => request.path.endsWith('/jobs') && !request.search).length < 5);
  });

  test('skips clearly foreign labels but reads unclear ones', async () => {
    const site = new FakeWorkday([job('R-1', { location: 'India - Mumbai', country: 'India' }), job('R-2', { location: 'North America - Any Site' }), job('R-3', { additional: ['Remote - Texas'] })]);
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).skipped_non_us, 1);
    assert.equal(latest(db).details_fetched, 2);
  });
});

describe('the first look', () => {
  const list = `/wday/cxs/testco/Careers/jobs`;
  const others = Array.from({ length: 60 }, (_, i) => job(`R-${100 + i}`, { title: 'Accountant', description: '<p>Bachelor’s degree</p>' }));

  test('pharmacy matches are read, checked and shown before the long list is read', async () => {
    const site = new FakeWorkday([...others, job('R-1', { startDate: '2026-12-01' })]);
    const db = testDb();
    let shownBefore = -1;
    site.fail = (path, method) => {
      if (path === list && method === 'POST' && !site.requests.at(-1)!.search && shownBefore < 0) shownBefore = feedAt(db).length;
      return null;
    };
    await runScan(db, site);
    assert.equal(shownBefore, 1);
    assert.equal(feedAt(db).length, 1);
  });

  test('it only changes the order: a job the search misses is still found, and nothing is read twice', async () => {
    // The employer's own search does not know that "Pharm D" is a PharmD.
    const hidden = job('R-2', { title: 'Formulary Lead', description: '<p><b>Requirements</b></p><ul><li>Pharm D required</li></ul><p>This is a fully remote position open to candidates anywhere in the United States.</p>' });
    const site = new FakeWorkday([...others, job('R-1'), hidden]);
    const db = testDb();
    await runScan(db, site);
    assert.deepEqual(feedAt(db).map((item) => item.requisitionId).sort(), ['R-1', 'R-2']);
    const opened = site.requests.filter((request) => request.path.startsWith('/wday/cxs/testco/Careers/job/')).map((request) => request.path);
    const [row] = [latest(db)];
    assert.equal(row.details_fetched, 62);
    // Every description once, plus one link check for each match.
    assert.equal(opened.length, 62 + 2);
    assert.equal(row.status, 'complete');
  });

  test('once an employer has been read in full, the search is not needed again', async () => {
    const site = new FakeWorkday([job('R-1'), ...others]);
    const db = testDb();
    await runScan(db, site);
    site.requests = [];
    await runScan(db, site, '2026-12-27T21:00:00Z');
    assert.equal(site.requests.filter((request) => request.search).length, 0);
  });

  test('an employer whose search fails is still read in full', async () => {
    const site = new FakeWorkday([job('R-1')]);
    site.fail = () => (site.requests.at(-1)!.search ? new Response('no', { status: 400 }) : null);
    const db = testDb();
    await runScan(db, site);
    assert.deepEqual([latest(db).status, feedAt(db).length], ['complete', 1]);
  });
});

describe('employers that share a hiring system', () => {
  const board = (name: string) => ({ id: name, name, sources: [{ id: `${name}-greenhouse`, connector: 'greenhouse', careersUrl: `https://job-boards.greenhouse.io/${name}`, method: 'test', hosts: ['boards-api.greenhouse.io', 'job-boards.greenhouse.io'], options: { board: name } }] });
  const posting = (id: number, absolute_url: string) => ({
    id, absolute_url, title: 'Formulary Lead', first_published: '2026-12-24T12:00:00Z', location: { name: 'Remote, United States' },
    content: '&lt;p&gt;&lt;b&gt;Requirements&lt;/b&gt;&lt;/p&gt;&lt;ul&gt;&lt;li&gt;PharmD required&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;This is a fully remote position.&lt;/p&gt;',
  });
  const page = '<html><h1>Formulary Lead</h1><button>Apply</button></html>';

  test('take turns, so the shared site never gets two requests at once', async () => {
    const open = new Map<string, number>();
    let most = 0;
    const turns = hostTurns();
    const fetchImpl = (async (input: URL) => {
      open.set(input.host, (open.get(input.host) ?? 0) + 1);
      most = Math.max(most, open.get(input.host)!);
      await new Promise((resolve) => setTimeout(resolve, 2));
      open.set(input.host, open.get(input.host)! - 1);
      if (input.pathname === '/robots.txt') return new Response('');
      const name = input.pathname.split('/')[3] ?? input.pathname.split('/')[1]!;
      if (input.pathname.endsWith('/jobs')) return Response.json({ jobs: [posting(1, `https://job-boards.greenhouse.io/${name}/jobs/1`)], meta: { total: 1 } });
      return input.host === 'boards-api.greenhouse.io' ? Response.json(posting(1, '')) : new Response(page);
    }) as unknown as typeof fetch;
    const db = testDb({ employers: ['alpha', 'beta', 'gamma', 'delta'].map(board) });
    await scan(db, { trigger: 'cli', now: at('2026-12-27T15:00:00Z'), semantic: null, ai: null, makeClient: (source) => new PoliteClient({ allowedHosts: source.hosts, userAgent: 'test', minDelayMs: 0, fetchImpl, turns }) });
    assert.equal(feedAt(db).length, 4);
    assert.equal(most, 1);
  });

  test('a posting that lives on the employer’s own site can be opened, one on a job board cannot', async () => {
    const fetchImpl = (async (input: URL) => {
      if (input.pathname === '/robots.txt') return new Response('');
      if (input.pathname.endsWith('/jobs')) return Response.json({ jobs: [posting(11, 'https://www.alpha-health.com/careers/11?gh_jid=11'), { ...posting(12, 'https://www.linkedin.com/jobs/12'), title: 'Second Lead' }], meta: { total: 2 } });
      if (input.host === 'boards-api.greenhouse.io') return Response.json(posting(Number(input.pathname.split('/').at(-1)), ''));
      return new Response(page);
    }) as unknown as typeof fetch;
    const db = testDb({ employers: [board('alpha')] });
    await scan(db, { trigger: 'cli', now: at('2026-12-27T15:00:00Z'), semantic: null, ai: null, makeClient: (source) => new PoliteClient({ allowedHosts: source.hosts, userAgent: 'test', minDelayMs: 0, fetchImpl }) });
    assert.deepEqual(feedAt(db).map((item) => item.url), ['https://www.alpha-health.com/careers/11?gh_jid=11']);
  });

  test('a job taken off the board is closed at the next check', async () => {
    let listed = true;
    const fetchImpl = (async (input: URL) => {
      if (input.pathname === '/robots.txt') return new Response('');
      if (input.pathname.endsWith('/jobs')) return Response.json({ jobs: listed ? [posting(1, 'https://job-boards.greenhouse.io/alpha/jobs/1')] : [], meta: { total: listed ? 1 : 0 } });
      if (input.host === 'boards-api.greenhouse.io') return listed ? Response.json(posting(1, '')) : Response.json({ status: 404, error: 'Job not found' }, { status: 404 });
      return new Response(page);
    }) as unknown as typeof fetch;
    const db = testDb({ employers: [board('alpha')] });
    const options = { trigger: 'cli' as const, semantic: null, ai: null, makeClient: (source: { hosts: string[] }) => new PoliteClient({ allowedHosts: source.hosts, userAgent: 'test', minDelayMs: 0, fetchImpl }) };
    await scan(db, { ...options, now: at('2026-12-27T15:00:00Z') });
    assert.equal(feedAt(db).length, 1);
    listed = false;
    await scan(db, { ...options, now: at('2026-12-27T21:00:00Z') });
    assert.equal(feedAt(db).length, 0);
    assert.equal(db.prepare('SELECT link_state FROM postings').get()!.link_state, 'closed');
  });
});

describe('failed scans and zero matches are different answers', () => {
  test('a complete scan can have zero matches', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1', { title: 'Accountant', description: '<p>Bachelor’s degree</p>' })]));
    assert.deepEqual([latest(db).status, latest(db).matched, latest(db).error], ['complete', 0, null]);
  });
  test('a site that is down is a failure, not zero matches', async () => {
    const site = new FakeWorkday([job('R-1')]);
    site.fail = (path) => (path.endsWith('/jobs') ? new Response('busy', { status: 503 }) : null);
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).status, 'failed');
    assert.match(sourceStatus(db)[0]!.last_error, /503/);
  });
  test('robots.txt is obeyed and reported', async () => {
    const site = new FakeWorkday([job('R-1')]);
    site.robots = 'User-agent: *\nDisallow: /wday/';
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).status, 'blocked');
    assert.equal(site.requests.some((request) => request.path.startsWith('/wday/')), false);
  });
  test('one unreadable description makes the scan partial and is tried again', async () => {
    const site = new FakeWorkday([job('R-1'), job('R-2')]);
    site.fail = (path) => (path.includes('R-2') ? new Response('', { status: 500 }) : null);
    const db = testDb();
    await runScan(db, site);
    assert.equal(latest(db).status, 'partial');
    assert.equal(feedAt(db).length, 1);
    site.fail = () => null;
    await runScan(db, site, '2026-12-27T21:00:00Z');
    assert.equal(latest(db).status, 'complete');
    assert.equal(feedAt(db, '2026-12-27T21:00:00Z').length, 2);
  });
});

describe('repeat scans', () => {
  test('nothing is duplicated, dates do not move, and unchanged descriptions are reused', async () => {
    const site = new FakeWorkday([job('R-1'), job('R-2', { title: 'Accountant', description: '<p>CPA</p>' })]);
    const db = testDb();
    await runScan(db, site);
    const before = one(db, 'SELECT posted_on, first_seen_at, last_verified_at FROM postings WHERE requisition_id = ?', 'R-1')!;
    site.requests = [];
    await runScan(db, site, '2026-12-27T21:00:00Z');
    const after = one(db, 'SELECT posted_on, first_seen_at, last_verified_at FROM postings WHERE requisition_id = ?', 'R-1')!;
    assert.equal(all(db, 'SELECT id FROM postings').length, 2);
    assert.deepEqual([after.posted_on, after.first_seen_at], [before.posted_on, before.first_seen_at]);
    assert.ok(after.last_verified_at > before.last_verified_at);
    assert.equal(latest(db).details_reused, 2);
    assert.equal(site.requests.some((request) => request.path.includes('/wday/') && request.path.includes('R-2')), false);
  });

  test('an employer refreshing the date does not reset the age', async () => {
    const listing = job('R-1', { startDate: '2026-12-20' });
    const site = new FakeWorkday([listing]);
    const db = testDb();
    await runScan(db, site, '2026-12-21T15:00:00Z');
    listing.startDate = '2026-12-27';
    await runScan(db, site, '2026-12-27T15:00:00Z');
    const row = one(db, 'SELECT posted_on, latest_posted_on FROM postings')!;
    assert.deepEqual([row.posted_on, row.latest_posted_on], ['2026-12-20', '2026-12-27']);
  });

  test('a changed description is judged again', async () => {
    const listing = job('R-1');
    const site = new FakeWorkday([listing]);
    const db = testDb();
    await runScan(db, site, '2026-12-24T15:00:00Z');
    assert.equal(feedAt(db, '2026-12-24T15:00:00Z').length, 1);
    listing.description = '<p><b>Requirements</b></p><ul><li>PharmD required</li></ul><p>This is a hybrid role.</p>';
    listing.location = 'Hartford, CT';
    await runScan(db, site, '2026-12-26T15:00:00Z');
    assert.equal(feedAt(db, '2026-12-26T15:00:00Z').length, 0);
  });

  test('the first import is labeled, later finds are not', async () => {
    const site = new FakeWorkday([job('R-1')]);
    const db = testDb();
    await runScan(db, site);
    site.jobs.push(job('R-2'));
    await runScan(db, site, '2026-12-28T15:00:00Z');
    const rows = all(db, 'SELECT requisition_id, initial_import FROM postings ORDER BY requisition_id');
    assert.deepEqual(rows.map((row) => row.initial_import), [1, 0]);
  });
});

describe('duplicates', () => {
  test('location copies of one requisition become one job with every location', async () => {
    const site = new FakeWorkday([
      job('R-7', { path: '/job/Remote-Texas/Clinical-Program-Manager_R-7', location: 'Remote - Texas' }),
      job('R-7', { path: '/job/Remote-Ohio/Clinical-Program-Manager_R-7-1', location: 'Remote - Ohio' }),
    ]);
    const db = testDb();
    await runScan(db, site);
    const feed = feedAt(db);
    assert.equal(feed.length, 1);
    assert.deepEqual(feed[0]!.locations.sort(), ['Remote - Ohio', 'Remote - Texas']);
  });
  test('different requisitions with the same title stay separate', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-7'), job('R-8')]));
    assert.equal(feedAt(db).length, 2);
  });
});

describe('links', () => {
  test('a job withdrawn by the employer leaves the feed and is marked closed', async () => {
    const listing = job('R-1');
    const site = new FakeWorkday([listing]);
    const db = testDb();
    await runScan(db, site);
    listing.gone = true;
    await runScan(db, site, '2026-12-27T21:00:00Z');
    assert.equal(feedAt(db).length, 0);
    assert.ok(one(db, 'SELECT closed_at FROM postings')!.closed_at);
  });
  test('a posting that stops taking applications is closed even though it still loads', async () => {
    const listing = job('R-1');
    const site = new FakeWorkday([listing]);
    const db = testDb();
    await runScan(db, site);
    listing.open = false;
    await runScan(db, site, '2026-12-27T21:00:00Z');
    assert.equal(feedAt(db).length, 0);
  });
  test('a closure notice on a page that loads fine is caught', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1', { pageHtml: '<h1>Clinical Program Manager</h1><p>Sorry, this position has been filled.</p>' })]));
    assert.equal(feedAt(db).length, 0);
    assert.match(one(db, 'SELECT note FROM link_checks')!.note, /has been filled/);
  });
  test('"open until the position is filled" is not a closure notice', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1', { pageHtml: '<h1>Clinical Program Manager</h1><p>Applications are accepted until the position is filled.</p>' })]));
    assert.equal(feedAt(db).length, 1);
  });
  test('a redirect to the general careers page is rejected', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1', { redirectTo: `https://${HOST}/Careers` })]));
    assert.equal(feedAt(db).length, 0);
    assert.equal(one(db, 'SELECT link_state FROM postings')!.link_state, 'mismatch');
  });
  test('a redirect to another company’s site is refused, not followed', async () => {
    const site = new FakeWorkday([job('R-1', { redirectTo: 'https://jobboard.example.net/apply/R-1' })]);
    const db = testDb();
    await runScan(db, site);
    assert.equal(feedAt(db).length, 0);
    assert.equal(site.requests.some((request) => request.path === '/apply/R-1'), false);
  });
  test('temporary trouble hides a job without closing it, and it comes back', async () => {
    const site = new FakeWorkday([job('R-1')]);
    const db = testDb();
    await runScan(db, site);
    site.fail = (path) => (path.startsWith('/Careers') ? new Error('connection reset') : null);
    await runScan(db, site, '2026-12-27T21:00:00Z');
    assert.equal(feedAt(db).length, 0);
    assert.deepEqual({ ...one(db, 'SELECT link_state, closed_at FROM postings')! }, { link_state: 'retry', closed_at: null });
    site.fail = () => null;
    await runScan(db, site, '2026-12-27T21:40:00Z', { linksOnly: true, trigger: 'retry' });
    assert.equal(feedAt(db).length, 1);
  });
});

describe('the feed', () => {
  test('shows seven days by default and keeps thirty for filters', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1', { startDate: '2026-12-20' }), job('R-2', { startDate: '2026-12-19' }), job('R-3', { startDate: '2026-11-27' })]));
    const feed = feedAt(db);
    assert.deepEqual(applyFilters(feed, {}, '2026-12-27').map((item) => item.requisitionId), ['R-1']);
    assert.equal(applyFilters(feed, { days: 30 }, '2026-12-27').length, 3);
  });
  test('undated jobs appear only in the First seen view', async () => {
    const site = new FakeWorkday([job('R-1')]);
    site.label = () => '';
    const original = site.fetch;
    site.fetch = async (input, init) => {
      const response = await original(input, init);
      if (!String(input).includes('/wday/cxs/testco/Careers/job/')) return response;
      const body = await response.json() as any;
      delete body.jobPostingInfo.startDate;
      return new Response(JSON.stringify(body));
    };
    const db = testDb();
    await runScan(db, site);
    assert.equal(applyFilters(feedAt(db), { days: 30 }, '2026-12-27').length, 0);
    assert.equal(applyFilters(feedAt(db), { seen: true }, '2026-12-27').length, 1);
  });
});

describe('career sites read from a sitemap', () => {
  const host = 'careers.example.org';
  const registry = {
    employers: [{ id: 'pageco', name: 'Page Company', sources: [{ id: 'pageco-pages', connector: 'sitemap', careersUrl: `https://${host}/`, method: 'test', hosts: [host], options: { sitemaps: [`https://${host}/sitemap.xml`], jobUrlPattern: '/job/', idPattern: '/(\\d+)$', newestFirst: true } }] }],
  };
  const client = (dates: Map<number, string>, opened: number[]) => () => new PoliteClient({
    allowedHosts: [host], userAgent: 'PharmDScout/test', minDelayMs: 0, sleep: async () => {},
    fetchImpl: (async (input: URL) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/robots.txt') return new Response('');
      if (pathname === '/sitemap.xml') return new Response(`<urlset>${[...dates.keys()].map((id) => `<url><loc>https://${host}/job/manager/${id}</loc></url>`).join('')}</urlset>`);
      const id = Number(pathname.split('/').at(-1));
      opened.push(id);
      const data = { '@type': 'JobPosting', title: 'Manager', datePosted: dates.get(id), identifier: `Q-${id}`, description: PHARMD_REQUIRED, jobLocationType: 'TELECOMMUTE', jobLocation: { address: { addressRegion: 'Ohio', addressCountry: 'US' } } };
      return new Response(`<h1>Manager</h1><script type="application/ld+json">${JSON.stringify(data)}</script><a>Apply</a>`);
    }) as unknown as typeof fetch,
  });

  test('newest pages are read first, reading stops once pages are too old, and old pages are not opened again', async () => {
    // Pages 1101 to 1200 are recent only at the top: 5 new ones, then 95 from the summer.
    const dates = new Map(Array.from({ length: 100 }, (_, i) => [1101 + i, i >= 95 ? '2026-12-22' : '2026-07-01'] as const));
    const db = testDb(registry);
    const first: number[] = [];
    await runScan(db, null as any, '2026-12-27T15:00:00Z', { makeClient: client(dates, first) });
    assert.deepEqual(first.slice(0, 5), [1200, 1199, 1198, 1197, 1196]);
    assert.ok(new Set(first).size < 60, `opened ${new Set(first).size}`);
    assert.equal(latest(db).status, 'complete');
    assert.equal(feedAt(db).length, 5);
    const second: number[] = [];
    await runScan(db, null as any, '2026-12-27T21:00:00Z', { makeClient: client(dates, second) });
    assert.deepEqual([...new Set(second)].sort(), [1196, 1197, 1198, 1199, 1200]);
  });
});

describe('a site that stops answering halfway', () => {
  test('known matches are checked first, so they stay in the list', async () => {
    const host = 'careers.example.org';
    const db = testDb({ employers: [{ id: 'pageco', name: 'Page Company', sources: [{ id: 'pageco-pages', connector: 'sitemap', careersUrl: `https://${host}/`, method: 'test', hosts: [host], options: { sitemaps: [`https://${host}/sitemap.xml`], jobUrlPattern: '/job/', idPattern: '/(\\d+)$', system: 'shared' } }] }] });
    let pages = [1001];
    let left = Infinity;
    const opened: string[] = [];
    const makeClient = () => new PoliteClient({
      allowedHosts: [host], userAgent: 'PharmDScout/test', minDelayMs: 0, sleep: async () => {}, system: 'shared',
      fetchImpl: (async (input: URL) => {
        const { pathname } = new URL(String(input));
        if (pathname === '/robots.txt') return new Response('');
        if (pathname === '/sitemap.xml') return new Response(`<urlset>${pages.map((id) => `<url><loc>https://${host}/job/manager/${id}</loc></url>`).join('')}</urlset>`);
        opened.push(pathname);
        left -= 1;
        if (left < 0) return new Response('', { status: 403 });
        const id = pathname.split('/').at(-1);
        return new Response(`<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Manager', datePosted: '2026-12-24', identifier: `Q-${id}`, description: PHARMD_REQUIRED, jobLocationType: 'TELECOMMUTE', jobLocation: { address: { addressRegion: 'Ohio', addressCountry: 'US' } } })}</script><a>Apply</a>`);
      }) as unknown as typeof fetch,
    });
    await runScan(db, null as any, '2026-12-25T15:00:00Z', { makeClient });
    assert.equal(feedAt(db).length, 1);
    // Two days later the site answers twice and then refuses everything.
    pages = Array.from({ length: 30 }, (_, index) => 2000 + index).concat(1001);
    left = 2;
    opened.length = 0;
    await runScan(db, null as any, '2026-12-27T15:00:00Z', { makeClient });
    assert.equal(opened[0], '/job/manager/1001');
    assert.ok(feedAt(db).some((job) => job.requisitionId === 'Q-1001'));
    assert.equal(latest(db).status, 'partial');
    assert.match(latest(db).coverage_note, /refused access/);
    assert.ok(opened.length <= 8, `asked ${opened.length} times`);
  });
});

describe('what the front page is told', () => {
  test('an employer with several career sites is counted once, and its brand is shown on the job', async () => {
    const source = (id: string, brand?: string) => ({ id, connector: 'workday', careersUrl: 'https://careers.example.org/', method: 'test', hosts: [HOST], options: { host: HOST, tenant: 'testco', site: 'Careers' }, brand });
    const db = testDb({ employers: [{ id: 'parent', name: 'Parent', sources: [source('parent-one', 'Brand One'), source('parent-two')] }, { id: 'other', name: 'Other', sources: [source('other-one')] }] });
    const site = new FakeWorkday([job('R-1')]);
    await runScan(db, site, undefined, { sourceIds: ['parent-one'] });
    const state = lastScan(db, new Date('2026-12-27T15:00:00Z'));
    assert.deepEqual([state.partial, state.waiting, state.failed], [['Parent'], ['Other'], []]);
    assert.deepEqual(feedAt(db).map((item) => [item.employer, item.brand]), [['Parent', 'Brand One']]);
    // The same requisition on a second career site of the same parent stays one job.
    await runScan(db, site, undefined, { sourceIds: ['parent-two'] });
    assert.equal(feedAt(db).length, 1);
    assert.deepEqual(lastScan(db, new Date('2026-12-27T15:00:00Z')).partial, []);
  });
  test('a search that ran out of time says so, and sites whose likeliest jobs were opened count as partly read', async () => {
    const db = testDb();
    assert.deepEqual([lastScan(db).cutOffAt, lastScan(db).waiting], [null, ['Test Company']]);
    run(db, "INSERT INTO scans(started_at, finished_at, status, trigger) VALUES ('2026-12-27T15:00:00Z', '2026-12-27T15:20:00Z', 'interrupted', 'cli')");
    run(db, "INSERT INTO meta(key, value) VALUES ('first_look:' || (SELECT id FROM sources LIMIT 1), '2026-12-27T15:10:00Z')");
    const state = lastScan(db, new Date('2026-12-27T15:30:00Z'));
    assert.deepEqual([state.cutOffAt, state.finishedAt, state.partial, state.waiting], ['2026-12-27T15:20:00Z', null, ['Test Company'], []]);
    // Once a later scan finishes, the page goes back to its usual line.
    await runScan(db, new FakeWorkday([job('R-1')]));
    assert.deepEqual([lastScan(db).cutOffAt, lastScan(db).partial], [null, []]);
  });
  test('a job leaves the feed the day after its last day to apply', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([job('R-1')]));
    run(db, "UPDATE postings SET closes_on = '2026-12-27'");
    assert.equal(feedAt(db, '2026-12-27T15:00:00Z').length, 1);
    assert.equal(feedAt(db, '2026-12-28T15:00:00Z').length, 0);
  });
  test('employers that could not be read are named, and never counted as having no jobs', async () => {
    const site = new FakeWorkday([job('R-1')]);
    site.fail = () => new Response('', { status: 503 });
    const db = testDb();
    assert.deepEqual([lastScan(db).failed, lastScan(db).waiting], [[], ['Test Company']]);
    await runScan(db, site);
    assert.deepEqual([lastScan(db).failed, lastScan(db).partial, lastScan(db).waiting], [['Test Company'], [], []]);
    site.fail = () => null;
    await runScan(db, site, '2026-12-27T16:00:00Z');
    assert.deepEqual([lastScan(db).failed, lastScan(db).byHand], [[], false]);
  });
});
