import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { compareWithKey, sampleJobs } from '../src/audit.ts';
import { readEmployment } from '../src/classify/facts.ts';
import { ABROAD, countryKind, placeKind, stateOfOffice, statesIn } from '../src/classify/places.ts';
import { ashby, greenhouse, lever, oracle, smartrecruiters } from '../src/connectors/boards.ts';
import { readJobPage, sitemap } from '../src/connectors/sitemap.ts';
import type { ConnectorContext } from '../src/connectors/types.ts';
import { flattenFacets, pickSplit, requisitionFromPath } from '../src/connectors/workday.ts';
import { hostTurns, HttpError, PoliteClient } from '../src/http.ts';
import { canonicalUrl, dedupeKey } from '../src/identity.ts';
import { checkRegistry, isEmployerHost, loadRegistry, sourcesOf, syncRegistry } from '../src/registry.ts';
import { parseRobots } from '../src/robots.ts';
import { config, ROOT } from '../src/config.ts';
import { createApp } from '../src/server.ts';
import { judgePage } from '../src/verify.ts';
import { ScanBusy } from '../src/scan.ts';
import { one, openDb, run, setMeta } from '../src/db.ts';
import { shouldSearch, whatIsDue } from '../src/worker.ts';
import { newestOn, readByDay as readByDayOf } from '../src/feed.ts';
import { applyFilters, fromParams, openToState, summarize, toParams, whyEmpty } from '../web/filter.js';
import { feedAt, FakeWorkday, PHARMD_REQUIRED, runScan, TEST_REGISTRY, testDb } from './helpers.ts';

describe('robots.txt', () => {
  test('reads the rules UnitedHealth Group publishes', () => {
    const robots = parseRobots('User-agent: *\nDisallow:/search-jobs/', 'PharmDScout/0.1');
    assert.equal(robots.allows('/search-jobs/pharmacist'), false);
    assert.equal(robots.allows('/job/eden-prairie/pharmacist/34088/1'), true);
  });
  test('the longest rule wins, wildcards work, and named groups replace the general one', () => {
    const robots = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: pharmdscout\nDisallow: /jobs/\nAllow: /jobs/open$\nCrawl-delay: 2', 'PharmDScout/0.1');
    assert.equal(robots.allows('/anything'), true);
    assert.equal(robots.allows('/jobs/1'), false);
    assert.equal(robots.allows('/jobs/open'), true);
    assert.equal(robots.crawlDelaySeconds, 2);
  });
});

describe('web client', () => {
  const make = (fetchImpl: any, extra = {}) => new PoliteClient({ allowedHosts: ['a.example.org'], userAgent: 'test', minDelayMs: 0, sleep: async () => {}, fetchImpl, ...extra });
  test('never contacts a host that is not approved', async () => {
    await assert.rejects(make(async () => new Response('')).request('https://b.example.org/'), (error: HttpError) => error.kind === 'not_allowed_host');
    await assert.rejects(make(async () => new Response('')).request('http://a.example.org/'), (error: HttpError) => error.kind === 'not_allowed_host');
  });
  test('waits between requests to one site', async () => {
    const waits: number[] = [];
    const client = make(async () => new Response('ok'), { minDelayMs: 500, now: () => 0, sleep: async (ms: number) => void waits.push(ms) });
    await client.request('https://a.example.org/1');
    await client.request('https://a.example.org/2');
    assert.deepEqual(waits, [500, 1000]);
  });
  test('retries a busy site but not a refusal', async () => {
    let calls = 0;
    const busy = make(async (url: URL) => (url.pathname === '/robots.txt' ? new Response('') : (calls += 1) < 3 ? new Response('', { status: 429 }) : new Response('ok')));
    assert.equal((await busy.request('https://a.example.org/x')).status, 200);
    calls = 0;
    const refused = make(async (url: URL) => { if (url.pathname !== '/robots.txt') calls += 1; return new Response('', { status: url.pathname === '/robots.txt' ? 200 : 403 }); });
    assert.equal((await refused.request('https://a.example.org/x')).status, 403);
    assert.equal(calls, 1);
  });
  test('a request to prove you are human is a no: it is not retried, and after three the shared system is left alone', async () => {
    const asked: string[] = [];
    const turns = hostTurns();
    const ask = (host: string) =>
      make(async (url: URL) => { asked.push(url.host); return new Response('<title>One moment</title>', { status: 429, headers: { 'cf-mitigated': 'challenge' } }); }, { allowedHosts: [host], turns })
        .request(`https://${host}/jobs`).catch((error: HttpError) => error);
    for (const name of ['a', 'b', 'c', 'd']) {
      const error = await ask(`${name}.jobsystem.example`) as HttpError;
      assert.equal(error.kind, 'blocked');
      assert.match(error.message, name === 'd' ? /was not tried/ : /prove they are human/);
    }
    assert.deepEqual(asked, ['a.jobsystem.example', 'b.jobsystem.example', 'c.jobsystem.example']);
    await ask('a.jobsystem.example');
    assert.equal(asked.length, 3);
    // Another system is still asked.
    await ask('careers.elsewhere.example');
    assert.equal(asked.length, 4);
  });
  test('sites run by the same company share one pace, and five refusals in a row end the visit for all of them', async () => {
    const waits: number[] = [];
    const turns = hostTurns();
    let refuse = false;
    let asked = 0;
    const client = (host: string, system: string) => make(async (url: URL) => {
      if (url.pathname !== '/robots.txt') asked += 1;
      return new Response('', { status: refuse && url.pathname !== '/robots.txt' ? 403 : 200 });
    }, { allowedHosts: [host], turns, system, minDelayMs: 1000, now: () => 0, sleep: async (ms: number) => void waits.push(ms) });
    const [one, two, other] = [client('jobs.one.example', 'shared'), client('jobs.two.example', 'shared'), client('jobs.other.example', '')];
    await one.request('https://jobs.one.example/1');
    await two.request('https://jobs.two.example/1');
    assert.deepEqual(waits, [1000, 2000, 3000]);
    refuse = true;
    for (let page = 1; page <= 5; page += 1) assert.equal((await one.request(`https://jobs.one.example/${page}`)).status, 403);
    asked = 0;
    for (const visit of [one.request('https://jobs.one.example/6'), two.request('https://jobs.two.example/2')]) {
      await assert.rejects(visit, (error: HttpError) => error.leaveAlone && error.kind === 'blocked' && /left alone until the next scan/.test(error.message));
    }
    assert.equal(asked, 0);
    assert.equal((await other.request('https://jobs.other.example/1')).status, 403);
  });
});

describe('places', () => {
  test('state codes that are also words count only when they are clearly places', () => {
    assert.deepEqual(statesIn('MD, DO, PA or RN in good standing'), []);
    assert.deepEqual(statesIn('Must live in TX, OR, or PA'), ['OR', 'PA', 'TX']);
    assert.deepEqual(statesIn('Indianapolis, IN'), ['IN']);
    assert.deepEqual(statesIn('West Virginia and Washington, DC'), ['DC', 'WV']);
  });
  test('labels', () => {
    assert.deepEqual([ABROAD, 'CA', 'IN', 'UK', 'US', 'PR'].map(countryKind), ['foreign', 'foreign', 'foreign', 'foreign', 'us', 'us']);
    assert.deepEqual(['San Juan, San Juan, Puerto Rico', 'Mason, OH, United States'].map(stateOfOffice), ['PR', 'OH']);
    assert.equal(placeKind('Taiwan - Taipei'), 'foreign');
    assert.equal(placeKind('Work At Home-Arizona'), 'us');
    for (const label of ['Home', '3 Locations', 'Remote', 'North America - Any Site']) assert.equal(placeKind(label), 'unclear');
  });
});

describe('identity', () => {
  test('one address per page', () => {
    assert.equal(canonicalUrl('https://X.example.org/en-US/Careers/job/A_1/?utm_source=x#top'), 'https://x.example.org/Careers/job/A_1');
    assert.equal(canonicalUrl('https://x.example.org/jobs?gh_jid=5&utm=1'), 'https://x.example.org/jobs?gh_jid=5');
  });
  test('requisition first, address second', () => {
    assert.equal(dedupeKey('a', ' r-1 ', 'https://x.example.org/1'), dedupeKey('a', 'R-1', 'https://x.example.org/2'));
    assert.notEqual(dedupeKey('a', null, 'https://x.example.org/1'), dedupeKey('a', null, 'https://x.example.org/2'));
    assert.notEqual(dedupeKey('a', 'R-1', 'https://x.example.org/1'), dedupeKey('b', 'R-1', 'https://x.example.org/1'));
  });
  test('Workday paths', () => {
    assert.equal(requisitionFromPath('/job/Home/Senior-Underwriter---Remote_R-17705'), 'R-17705');
    assert.equal(requisitionFromPath('/job/New-York/Director_4969516-1'), '4969516');
  });
});

describe('closed pages', () => {
  const posting = { requisitionId: 'R-1', title: 'Manager', url: 'https://x.example.org/job/manager_R-1', listingKey: '' };
  const judge = (text: string, extra = {}) => judgePage(posting, { status: 200, finalUrl: posting.url, text, ...extra }).state;
  for (const notice of ['This job is no longer available.', 'The position you are trying to apply for has been filled', 'Sorry, this requisition has been closed.', 'The page you are looking for doesn’t exist', 'Job not found', 'Applications are now closed']) {
    test(notice, () => assert.equal(judge(`<p>${notice}</p>`), 'closed'));
  }
  for (const fine of ['Applications are accepted until the position is filled.', 'We will close the posting once the role is filled.', 'We no longer require a cover letter.']) {
    test(`not closed: ${fine}`, () => assert.equal(judge(`<h1>Manager</h1><p>${fine}</p>`), 'open'));
  }
  test('another job at the same address is a mismatch', () => {
    assert.equal(judge('<script type="application/ld+json">{"@type":"JobPosting","title":"Driver","identifier":{"value":"R-9"}}</script>'), 'mismatch');
  });
  test('gone and unavailable', () => {
    assert.equal(judge('', { status: 410 }), 'closed');
    assert.equal(judge('', { status: 503 }), 'retry');
  });
});

describe('Workday result limit', () => {
  test('picks a filter that covers every job and fits', () => {
    const facets = flattenFacets([
      { facetParameter: 'timeType', values: [{ id: 'f', count: 2900 }, { id: 'p', count: 100 }] },
      { facetParameter: 'group', values: [{ facetParameter: 'family', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1500 }] } as any] },
      { facetParameter: 'remote', values: [{ id: 'r', count: 200 }, { id: 'h', count: 100 }] },
    ]);
    assert.equal(pickSplit(facets, {}, 2000, 2000)!.facet.parameter, 'family');
  });
});

describe('other hiring systems', () => {
  const context = (options: Record<string, any>, answers: Record<string, unknown>): ConnectorContext => ({
    source: { id: 's', employerId: 'e', connector: 'x', careersUrl: '', method: '', hosts: [], options },
    today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30,
    http: {
      requestCount: 0,
      async request(url) {
        const key = Object.keys(answers).find((part) => url.includes(part));
        if (!key) return { requestedUrl: url, finalUrl: url, status: 404, contentType: '', text: '' };
        const value = answers[key];
        return { requestedUrl: url, finalUrl: url, status: 200, contentType: '', text: typeof value === 'string' ? value : JSON.stringify(value) };
      },
    },
  });
  test('Greenhouse uses the first publish date, never the last edit', async () => {
    const c = context({ board: 'x' }, { '/jobs?content=true': { meta: { total: 1 }, jobs: [{ id: 5, title: 'Drug Information Lead', absolute_url: 'https://boards.greenhouse.io/x/jobs/5', first_published: '2026-12-20T10:00:00-05:00', updated_at: '2026-12-27T10:00:00-05:00', location: { name: 'Remote, US' }, content: '&lt;p&gt;PharmD required&lt;/p&gt;' }] } });
    const [job] = (await greenhouse.list(c)).jobs;
    const detail = await greenhouse.detail(c, job!);
    assert.equal(detail.posted.on, '2026-12-20');
    assert.equal(detail.descriptionHtml, '<p>PharmD required</p>');
  });
  test('Lever', async () => {
    const c = context({ site: 'x' }, { 'skip=0': [{ id: 'abc', text: 'Medical Writer', hostedUrl: 'https://jobs.lever.co/x/abc', createdAt: Date.UTC(2026, 11, 20, 17), workplaceType: 'remote', country: 'US', categories: { location: 'Remote', commitment: 'Contract' }, description: '<p>Hi</p>', lists: [{ text: 'Requirements', content: '<li>PharmD</li>' }] }] });
    const [job] = (await lever.list(c)).jobs;
    const detail = await lever.detail(c, job!);
    assert.deepEqual([detail.posted.on, detail.workTypeLabel, detail.employmentLabel], ['2026-12-20', 'remote', 'Contract']);
    assert.match(detail.descriptionHtml, /Requirements.*PharmD/);
  });
  test('Ashby', async () => {
    const c = context({ board: 'x' }, { 'job-board/x': { jobs: [{ id: 'q', title: 'Clinical Lead', jobUrl: 'https://jobs.ashbyhq.com/x/q', publishedAt: '2026-12-20T15:00:00.000+00:00', isRemote: true, employmentType: 'FullTime', location: 'United States', descriptionHtml: '<p>PharmD</p>' }] } });
    const [job] = (await ashby.list(c)).jobs;
    const detail = await ashby.detail(c, job!);
    assert.deepEqual([detail.posted.on, detail.workTypeLabel, detail.employmentLabel], ['2026-12-20', 'Remote', 'Full Time']);
  });
  test('SmartRecruiters', async () => {
    const c = context({ company: 'X' }, { 'postings?limit': { totalFound: 1, content: [{ id: '7', name: 'Safety Scientist', refNumber: 'REF7', releasedDate: '2026-12-20T15:00:00.000Z', location: { remote: true, country: 'us' } }] }, 'postings/7': { id: '7', name: 'Safety Scientist', refNumber: 'REF7', releasedDate: '2026-12-20T15:00:00.000Z', active: true, postingUrl: 'https://jobs.smartrecruiters.com/X/7', location: { remote: true, country: 'us' }, jobAd: { sections: { qualifications: { title: 'Qualifications', text: '<p>PharmD</p>' } } } } });
    const [job] = (await smartrecruiters.list(c)).jobs;
    const detail = await smartrecruiters.detail(c, job!);
    assert.deepEqual([detail.requisitionId, detail.posted.on, detail.workTypeLabel], ['REF7', '2026-12-20', 'Remote']);
  });
  test('Oracle', async () => {
    const c = context({ host: 'x.fa.us2.oraclecloud.com', siteNumber: 'CX_1' }, { 'recruitingCEJobRequisitions?': { items: [{ TotalJobsCount: 1, requisitionList: [{ Id: 9, Title: 'Formulary Lead', PostedDate: '2026-12-20', PrimaryLocation: 'United States' }] }] }, 'recruitingCEJobRequisitionDetails?': { items: [{ Id: 9, Title: 'Formulary Lead', ExternalPostedStartDate: '2026-12-20T14:00:00+00:00', WorkplaceType: 'Remote', ExternalQualificationsStr: '<p>PharmD</p>' }] } });
    const [job] = (await oracle.list(c)).jobs;
    const detail = await oracle.detail(c, job!);
    assert.deepEqual([detail.requisitionId, detail.posted.on, detail.workTypeLabel], ['9', '2026-12-20', 'Remote']);
  });
  test('career pages with a sitemap and job data', async () => {
    const page = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Clinical Program Manager","datePosted":"2026-12-4","identifier":{"@type":"PropertyValue","value":"2410080"},"description":"&lt;p&gt;PharmD required&lt;/p&gt;","jobLocationType":"TELECOMMUTE","jobLocation":[{"address":{"addressLocality":"Eden Prairie","addressRegion":"Minnesota","addressCountry":"US"}}]}</script>`;
    const url = 'https://careers.example.org/job/eden-prairie/clinical-program-manager/34088/105025303568';
    const c = context({ sitemaps: ['https://careers.example.org/sitemap.xml'], jobUrlPattern: '/job/[^/]+/[^/]+/34088/\\d+', idPattern: '/(\\d+)/?$' }, { 'sitemap.xml': `<urlset><url><loc>${url}</loc></url><url><loc>https://careers.example.org/about</loc></url></urlset>` });
    const listed = await sitemap.list(c);
    assert.deepEqual(listed.jobs.map((job) => job.requisitionId), ['105025303568']);
    const detail = readJobPage(c, page, url, '105025303568');
    assert.deepEqual([detail.requisitionId, detail.posted.on, detail.workTypeLabel, detail.locations], ['2410080', '2026-12-04', 'Remote (TELECOMMUTE)', ['Eden Prairie, Minnesota, United States']]);
    assert.equal(detail.descriptionHtml, '<p>PharmD required</p>');
  });

  test('the employer’s own place labels replace towns that a map made up', () => {
    const page = (header: string, place: object) => `<h1>Regulatory Lead</h1><p>${header}</p><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Regulatory Lead', datePosted: '2026-12-14', identifier: 'R-1', description: '<p>PharmD preferred.</p>', jobLocation: [{ address: place }] })}</script>`;
    const washington = { addressLocality: 'Washington', addressRegion: 'District of Columbia', addressCountry: 'United States' };
    const read = (options: object, header: string, place: object = washington) => { const job = readJobPage(context(options, {}), page(header, place), 'https://careers.example.org/job/1', null); return [job.locations, job.workTypeLabel]; };
    const line = { onPage: { places: '\\bLOCATION:\\s*(.+?)\\s+WORK LOCATION TYPE:', workType: '\\bWORK LOCATION TYPE:\\s*(.+?)\\s+DATE POSTED' } };
    assert.deepEqual(read(line, 'JOB ID: R-1 LOCATION: United States - Remote ; US - Texas - Houston WORK LOCATION TYPE: Remote DATE POSTED: Dec. 14, 2026'), [['United States - Remote', 'US - Texas - Houston'], 'Remote']);
    assert.deepEqual(read(line, 'No facts here'), [['Washington, District of Columbia, United States'], null]);
    assert.deepEqual(read({ placeMeansRemote: ['Remote, OR'] }, '', { addressLocality: 'Remote', addressRegion: 'OR' }), [['Remote'], null]);
  });

  const phenom = (job: object, data: object = {}) => {
    const posting = { '@type': 'JobPosting', title: 'Medical Writer', datePosted: '2026-12-10', identifier: { value: 'R-1' }, description: '<p>PharmD preferred.</p>', jobLocation: [{ address: { addressLocality: 'Indianapolis', addressRegion: 'Indiana', addressCountry: 'United States of America' } }], ...data };
    const record = { jobDetail: { status: 200, data: { job: { title: 'Medical Writer', cityState: 'Indianapolis, Indiana', locationName: 'US: USA Remote', postedDate: '2026-11-30T00:00:00.000+0000', isRemote: true, applyUrl: 'https://jobs.example/apply', postingStatus: 'OPEN', note: 'a "}" in the text', ...job } } } };
    return `<h2>We're sorry… the job you are trying to apply for has been filled.</h2><script type="application/ld+json">${JSON.stringify(posting)}</script><script>phApp.ddo = ${JSON.stringify(record)}; phApp.other = {};</script>`;
  };
  test('the hiring system’s own record in the page gives the real date, place and work type', () => {
    const read = (job: object = {}, data: object = {}) => readJobPage(context({}, {}), phenom(job, data), 'https://careers.example.org/us/en/job/R-1/Medical-Writer', 'R-1');
    const detail = read();
    assert.deepEqual([detail.posted.on, detail.locations, detail.workTypeLabel, detail.open], ['2026-11-30', ['US: USA Remote'], 'Remote: yes', null]);
    // The earlier of the two dates counts, whichever it is.
    assert.equal(read({ postedDate: '2026-12-20T00:00:00.000+0000' }).posted.on, '2026-12-10');
    assert.equal(read({ isRemote: false, locationType: 'Not Remote' }).workTypeLabel, null);
    assert.equal(read({ isRemote: false, workplace: 'Hybrid' }).workTypeLabel, 'Hybrid');
    assert.equal(read({ postingStatus: 'CLOSED' }).open, false);
    // An office stays an office, and a second remote place keeps the employer's meaning.
    const two = [{ address: { addressLocality: 'Indianapolis', addressRegion: 'Indiana', addressCountry: 'US' } }, { address: { addressLocality: 'Remote', addressRegion: 'Indiana', addressCountry: 'US' } }];
    const remaining = JSON.stringify([{ cityState: 'Remote, Indiana', locationId: 'REC_JOB_POST_LOC_US_Remote' }]);
    assert.deepEqual(read({ locationName: 'US, Indianapolis IN', remainingLocs: remaining }, { jobLocation: two }).locations, ['Indianapolis, Indiana, United States', 'US Remote']);
  });
  test('a brand-new job is read from that record until the site adds its search-engine data', () => {
    const url = 'https://careers.example.org/us/en/job/R-7/Drug-Information-Lead';
    const record = (job: object) => `<h2>We're sorry… the job you are trying to apply for has been filled.</h2><script>phApp.ddo = ${JSON.stringify({ jobDetail: { data: { job: {
      title: 'Drug Information Lead', jobId: 'R-7', reqId: 'MN466', postedDate: '2026-12-27T00:00:00.000+0000', type: 'Full time', description: '<p>PharmD required.</p><ul><li>This role is fully remote.</li></ul>', applyUrl: 'https://jobs.example/apply', postingStatus: 'OPEN',
      multi_location: [{ city: 'Raleigh', state: 'North Carolina', country: 'United States of America' }, { city: 'Remote', state: 'Illinois', cityState: 'Remote, Illinois', locationName: 'Remote, Illinois', country: 'United States of America' }], ...job } } } })};</script>`;
    const read = (job: object = {}) => readJobPage(context({}, {}), record(job), url, 'R-7');
    const detail = read();
    assert.deepEqual([detail.requisitionId, detail.title, detail.posted.on, detail.employmentLabel, detail.open], ['R-7', 'Drug Information Lead', '2026-12-27', 'Full time', null]);
    assert.deepEqual([detail.locations, detail.countries], [['Raleigh, North Carolina, United States of America', 'Remote, Illinois'], ['United States of America']]);
    assert.equal(detail.descriptionHtml, '<p>PharmD required.</p><ul><li>This role is fully remote.</li></ul>');
    // Some sites name one place outside the list.
    assert.deepEqual(read({ multi_location: null, city: 'Miami', state: 'Florida', country: 'USA' }).locations, ['Miami, Florida, USA']);
    // The Apply link of such a page passes the test. Another job at the same address does not, and a page without a record is closed.
    const judge = (text: string) => judgePage({ requisitionId: 'R-7', title: 'Drug Information Lead', url, listingKey: 'R-7' }, { status: 200, finalUrl: url, text }).state;
    assert.deepEqual([judge(record({})), judge(record({ jobId: 'R-8', title: 'Store Manager' })), judge(record({ postingStatus: 'CLOSED' })), judge(record({ title: null }))], ['open', 'mismatch', 'closed', 'closed']);
    assert.throws(() => readJobPage(context({}, {}), record({ title: null }), url, 'R-7'), /Closure notice/);
  });
  test('after an edit the words people see count, not the older ones in the search-engine data', () => {
    const page = phenom({ title: 'Director, Medical Writing', description: '<p>PharmD preferred.</p><p>10+ years of experience</p>' }, { title: 'Executive Director, Medical Writing', description: '<p>PharmD required.</p><p>15+ years of experience</p>' });
    const detail = readJobPage(context({}, {}), page, 'https://careers.example.org/us/en/job/R-1/Director-Medical-Writing', 'R-1');
    assert.deepEqual([detail.requisitionId, detail.title, detail.descriptionHtml], ['R-1', 'Director, Medical Writing', '<p>PharmD preferred.</p><p>10+ years of experience</p>']);
    // A record without a description leaves the search-engine data in charge.
    assert.equal(readJobPage(context({}, {}), phenom({ title: 'Other words' }), 'https://careers.example.org/us/en/job/R-1/x', 'R-1').title, 'Medical Writer');
  });
  test('the posting day printed on the page beats a later day in its search-engine data', () => {
    const read = (printed: string, printsDate?: string) => readJobPage(context({ printsDate }, {}), `<h1>Pharmacist</h1><p>${printed}</p><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Pharmacist', datePosted: '2026-12-23', identifier: 'A1', description: '<p>License required</p>' })}</script>`, 'https://careers.example.org/job/1', null).posted.on;
    assert.equal(read('Date posted: 12/04/2026 Overtime status', 'month first'), '2026-12-04');
    assert.equal(read('DATE POSTED: Dec. 22, 2026', 'month first'), '2026-12-22');
    assert.equal(read('Posting Date</p><p>12/16/2026', 'month first'), '2026-12-16');
    assert.equal(read('Date posted 07/12/2026', 'day first'), '2026-12-07');
    // A later day is a refresh, and sites the registry does not name are left as they are.
    assert.equal(read('Date posted: 12/26/2026', 'month first'), '2026-12-23');
    assert.deepEqual([read('Date posted: 12/04/2026'), read('No date here', 'month first')], ['2026-12-23', '2026-12-23']);
  });
  test('the hidden "has been filled" panel on such pages closes nothing, but the record and visible notices do', () => {
    const identity = { requisitionId: 'R-1', title: 'Medical Writer', url: 'https://careers.example.org/us/en/job/R-1/Medical-Writer', listingKey: 'R-1' };
    const judge = (text: string) => judgePage(identity, { status: 200, finalUrl: identity.url, text }).state;
    assert.equal(judge(phenom({})), 'open');
    assert.equal(judge(phenom({ postingStatus: 'Closed' })), 'closed');
    assert.equal(judge('<h2>We’re sorry… the job you are trying to apply for has been filled.</h2>'), 'closed');
  });
  test('the likeliest pages are read first, and pages last changed long ago are known to be old', async () => {
    const page = (path: string, changed: string) => `<url><loc>https://careers.example.org${path}</loc><lastmod>${changed}</lastmod></url>`;
    const files = { 'sitemap.xml': `<urlset>${[page('/job/1/Store-Cashier', '2026-12-26'), page('/job/2/Pharmacy-Technician', '2026-12-26'), page('/job/3/Formulary-Analyst', '2026-12-20'), page('/job/4/Clinical-Pharmacist-Remote', '2026-12-10'), page('/job/5/Drug-Safety-Lead', '2026-10-01')].join('')}</urlset>` };
    const options = { sitemaps: ['https://careers.example.org/sitemap.xml'], jobUrlPattern: '/job/\\d+/', idPattern: '/job/(\\d+)/', dated: true };
    const c = context(options, files);
    assert.deepEqual((await sitemap.search!(c, [])).map((job) => job.requisitionId), ['4', '3']);
    const { jobs } = await sitemap.list(c);
    assert.deepEqual(jobs.map((job) => job.requisitionId), ['1', '2', '3', '4', '5']);
    assert.ok(jobs.at(-1)!.posted.atLeastDaysOld! >= 80);
    // Without a real change date nothing is assumed about age.
    const undated = await sitemap.list(context({ ...options, dated: false }, files));
    assert.ok(undated.jobs.every((job) => job.posted.atLeastDaysOld === undefined && job.locationText === ''));
  });
  test('facts the page prints but its data leaves out', () => {
    const data = { '@type': 'JobPosting', title: 'Pharmacist', datePosted: '2026-12-15', identifier: 'A1B2', description: '<p>License required</p>', employmentType: 'Standard' };
    const html = `<h1>Pharmacist</h1><p>Primary Location Atlanta, Georgia Worker Location: Remote Schedule Full-time Scheduled Weekly Hours: 40 Salary $66900 - $86460 / year</p><p>Job Reference: JR216060</p><script type="application/ld+json">${JSON.stringify(data)}</script>`;
    const c = context({ placePattern: '/job/([^/]+)/', onPage: { requisition: 'Job Reference:\\s*(JR\\d+)', workType: 'Worker Location:\\s*(\\w+)', employment: '\\bSchedule\\s+(.{3,30}?)\\s+Scheduled Weekly Hours', facts: ['Salary \\$[\\d,.]+ - \\$[\\d,.]+ / \\w+'] } }, {});
    const detail = readJobPage(c, html, 'https://careers.example.org/job/united-states/pharmacist/1/2', '2');
    assert.deepEqual([detail.requisitionId, detail.workTypeLabel, detail.employmentLabel, detail.locations], ['JR216060', 'Remote', 'Full-time', ['United States']]);
    assert.match(detail.descriptionHtml, /<p>Salary \$66900 - \$86460 \/ year<\/p>$/);
    // "Remote: No" says nothing about what the job is instead.
    assert.equal(readJobPage(c, html.replace('Worker Location: Remote', 'Worker Location: No'), 'https://careers.example.org/job/x/y/1/2', '2').workTypeLabel, null);
  });
  test('Kaiser prints "Temporary" and where the work is done, and its data leaves both out', () => {
    const options = sourcesOf(loadRegistry()).find((source) => source.id === 'kaiser-careers')!.options;
    const data = { '@type': 'JobPosting', title: 'Pharmacist I', datePosted: '2026-12-28', description: '<p>Pharmacist License (Washington) required at hire</p>', employmentType: 'Standard' };
    const page = (status: string, place: string) =>
      `<h1>Pharmacist I</h1><p>${status}</p><p>Worker Location: Remote</p><p>Schedule Part-time</p><p>Scheduled Weekly Hours: 8</p><p>Date posted: 12/24/2026</p><p>${place}</p><script type="application/ld+json">${JSON.stringify(data)}</script>`;
    const read = (html: string) => readJobPage(context(options, {}), html, 'https://careers.example.org/job/renton/pharmacist-i/641/105', '105');
    const remote = read(page('Employee Status: Temporary', 'Remote: Work location is the remote workplace (from home) within KP authorized states. Worker location must align with policy.'));
    assert.deepEqual(readEmployment(remote.employmentLabel, remote.title, []), ['Part time', 'Temporary']);
    assert.match(remote.descriptionHtml, /<p>Work location is the remote workplace \(from home\) within KP authorized states<\/p>$/);
    assert.equal(remote.posted.on, '2026-12-24');
    const plain = read(page('', 'Remote: Work location is on-site at a KP location.'));
    assert.deepEqual(readEmployment(plain.employmentLabel, plain.title, []), ['Part time']);
    assert.doesNotMatch(plain.descriptionHtml, /Work location/);
  });
  test('when a site names the state of every U.S. job, a place without one is abroad', () => {
    const page = (town: string) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'T', description: '<p>x</p>', jobLocation: [{ address: { addressLocality: town } }] })}</script>`;
    const read = (town: string) => readJobPage(context({ namesEveryState: true }, {}), page(town), 'https://careers.example.org/job/1', '1').countries;
    assert.deepEqual([read('Mettawa, IL'), read('Bucharest, Bucharest')], [[], [ABROAD]]);
  });
  test('facts written into the page’s tags, as SuccessFactors sites do', () => {
    const page = (metas: string) => `<h1>Title: <span itemprop="title">Drug Safety Lead &amp; Writer</span></h1><p>Job Req Id: 17409</p>${metas}<span itemprop="description"><span><p>PharmD preferred.</p></span><span>Remote role.</span></span><p>Similar jobs</p>`;
    const read = (metas: string, options = {}) => readJobPage(context({ onPage: { requisition: 'Job Req Id:\\s*(\\d+)' }, ...options }, {}), page(metas), 'https://careers.example.org/job/Northbrook-Lead/1459568800/', '1459568800');
    const meta = (name: string, content: string) => `<meta itemprop="${name}" content="${content}">`;
    const detail = read(`${meta('streetAddress', 'Warsaw, PL, 00-844')}${meta('addressLocality', 'Northbrook')}${meta('addressRegion', 'IL')}${meta('addressCountry', 'US')}${meta('datePosted', 'Thu Dec 17 00:00:00 UTC 2026')}`);
    assert.deepEqual([detail.requisitionId, detail.title, detail.posted.on, detail.locations], ['17409', 'Drug Safety Lead & Writer', '2026-12-17', ['Northbrook, IL, United States', 'Warsaw, Poland']]);
    assert.equal(detail.descriptionHtml, '<span><p>PharmD preferred.</p></span><span>Remote role.</span>');
    // Pieces of a cut-up address are not a region and a country.
    const cut = read(`${meta('addressLocality', 'Ridgefield, CT')}${meta('addressRegion', 'Unit')}${meta('addressCountry', 'Co')}${meta('datePosted', 'Sat Dec 19 02:00:00 UTC 2026')}`, { namesEveryState: true });
    assert.deepEqual([cut.posted.on, cut.locations, cut.countries], ['2026-12-18', ['Ridgefield, CT'], []]);
  });
  test('a page without job data is read from its visible lines, up to the second Apply button', () => {
    const visible = { titleBefore: '^Apply$', requisition: '^Job Number:\\s*(\\d+)', posted: '^Date Posted:\\s*([\\d/]+)', location: '^Location:\\s*(.+)', country: '^Country:\\s*(.+)', employment: '^Type:\\s*(.+)', start: '^Type:', end: '^Apply$' };
    const lines = ['PRN Pharmacist, Remote', 'Apply', 'Job Number: 20192900', 'Country: United States', 'Date Posted: 12/17/2026', 'Type: Part time', 'Work Schedule: PRN', 'Active pharmacy license(s) in state of residence.', 'Location: not from this line', 'Apply', 'Pharmacy Technician, Dublin'];
    const detail = readJobPage(context({ visible }, {}), `<h1>A heading inside the job text</h1>${lines.map((line) => `<p>${line}</p>`).join('')}`, 'https://careers.example.org/job/1', null);
    assert.deepEqual([detail.requisitionId, detail.title, detail.posted.on, detail.locations, detail.countries, detail.employmentLabel], ['20192900', 'PRN Pharmacist, Remote', '2026-12-17', ['United States'], ['United States'], 'Part time']);
    assert.equal(detail.descriptionHtml, '<p>Work Schedule: PRN</p><p>Active pharmacy license(s) in state of residence.</p><p>Location: not from this line</p>');
  });
});

describe('employer registry', () => {
  test('the shipped registry is valid, wide, and counts each parent company once', () => {
    const employers = loadRegistry(join(ROOT, 'config', 'employers.json')).employers.filter((employer) => employer.enabled !== false);
    assert.ok(employers.length >= 90, String(employers.length));
    assert.equal(new Set(employers.map((employer) => employer.name)).size, employers.length);
    // No career site is listed twice under different names.
    const places = employers.flatMap((employer) => employer.sources.map((source) => JSON.stringify([source.connector, source.options.host, source.options.site, source.options.board, source.options.company, source.options.sitemaps]).toLowerCase()));
    assert.equal(new Set(places).size, places.length);
  });
  test('a link from an employer’s feed must be an ordinary public site', () => {
    for (const host of ['www.alpha-health.com', 'careers.alpha.org']) assert.equal(isEmployerHost(host), true, host);
    for (const host of ['www.linkedin.com', 'jobs.indeed.com', 'localhost', '127.0.0.1', '10.0.0.5', 'server.internal', 'printer.local', 'alpha.com:8443']) assert.equal(isEmployerHost(host), false, host);
  });
  test('job boards are refused', () => {
    for (const host of ['www.indeed.com', 'www.linkedin.com', 'www.ziprecruiter.com', 'www.glassdoor.com']) {
      const problems = checkRegistry({ employers: [{ id: 'x1', name: 'X', sources: [{ id: 'x-1', connector: 'sitemap', careersUrl: `https://${host}/`, method: '', hosts: [host], options: {} }] }] });
      assert.ok(problems.some((problem) => problem.includes('job board')), host);
    }
  });
});

describe('filters', () => {
  const site = new FakeWorkday([
    { req: 'R-1', title: 'Clinical Pharmacist (PRN)', description: '<b>Requirements</b><ul><li>Active pharmacist license in Texas</li></ul><p>Remote position. Candidates must reside in Texas.</p><p>The hourly pay range is $60.00 - $70.00 per hour.</p>', startDate: '2026-12-26', location: 'Remote - Texas' },
    { req: 'R-2', title: 'Formulary Strategy Lead', description: `${PHARMD_REQUIRED}<p>The salary range is $90,000 - $110,000.</p>`, startDate: '2026-12-22' },
    { req: 'R-3', title: 'Medical Writer', description: '<b>Requirements</b><ul><li>MD, PharmD or PhD</li></ul><p>This is a remote role.</p>', startDate: '2026-12-10', location: 'Remote' },
  ]);
  const db = testDb();
  let jobs: ReturnType<typeof feedAt> = [];
  before(async () => {
    await runScan(db, site);
    jobs = feedAt(db);
  });
  const ids = (filters: any) => applyFilters(jobs, { days: 30, ...filters }, '2026-12-27').map((job) => job.requisitionId).sort();
  test('age, title toggle, degree, type, pay and keywords', () => {
    assert.deepEqual(ids({ days: 1 }), ['R-1']);
    assert.deepEqual(ids({ days: 2 }), ['R-1']);
    assert.deepEqual(ids({ days: 7 }), ['R-1', 'R-2']);
    assert.deepEqual(ids({ hideTitle: true }), ['R-2', 'R-3']);
    assert.deepEqual(ids({ degrees: ['Accepted'] }), ['R-3']);
    assert.deepEqual(ids({ types: ['PRN'] }), ['R-1']);
    assert.deepEqual(ids({ payMin: 120000 }), ['R-1']);
    assert.deepEqual(ids({ payMin: 120000, payUnlisted: true }), ['R-1', 'R-3']);
    assert.deepEqual(ids({ q: 'managed care' }), ['R-2']);
    assert.deepEqual(ids({ view: 'hidden' }), ['R-2']);
  });
  test('state and license', () => {
    assert.deepEqual(ids({ state: 'TX' }), ['R-1', 'R-2', 'R-3']);
    assert.deepEqual(ids({ state: 'NJ' }), ['R-2', 'R-3']);
    assert.equal(openToState(jobs.find((job) => job.requisitionId === 'R-3')!, 'NJ'), 'unknown');
    assert.deepEqual(ids({ licensedIn: ['NJ', 'NY'] }), ['R-2', 'R-3']);
    assert.deepEqual(ids({ license: 'Required' }), ['R-1']);
  });
  test('each job is counted once', () => {
    assert.deepEqual(summarize(jobs), { total: 3, missedByTitleSearch: 2, missedByDegree: { Required: 1, Accepted: 1, Preferred: 0, Unspecified: 0 } });
  });
  test('four orders: newest, hidden jobs, pay, and the last day to apply', () => {
    const in_ = (sort: string) => applyFilters(jobs.map((job) => (job.requisitionId === 'R-3' ? { ...job, closesOn: '2026-12-30' } : job)), { days: 30, sort }, '2026-12-27').map((job) => job.requisitionId);
    assert.deepEqual([in_('newest'), in_('hidden'), in_('pay')[0], in_('closing')[0]], [['R-1', 'R-2', 'R-3'], ['R-2', 'R-3', 'R-1'], 'R-1', 'R-3']);
    assert.deepEqual(in_('anything else'), in_('newest'));
  });
  test('an empty short period says what was read and when the newest job that fits was posted', () => {
    const readByDay = { '2026-12-18': 1528, '2026-12-23': 1609, '2026-12-24': 1007, '2026-12-25': 157, '2026-12-26': 216, '2026-12-27': 143, '2026-12-28': 2 };
    const why = whyEmpty(2, { readByDay, newestOn: '2026-12-24' }, '2026-12-27');
    assert.deepEqual(why.lines, ['The app read 518 jobs of any kind posted since Friday, Dec 25. None fit.', 'The newest one that fits is from Thursday, Dec 24.']);
    assert.equal(why.byDay, 'Jobs read, by posting day: Mon 0, Tue 0, Wed 1,609, Thu 1,007, Fri 157, Sat 216, Sun 143.');
    assert.equal(why.instead, 7);
    // Unclear jobs from those days are not kept quiet.
    const unclear = (unclearByDay: Record<string, number>) => whyEmpty(2, { readByDay, unclearByDay, newestOn: '2026-12-24' }, '2026-12-27').lines[1];
    assert.deepEqual([unclear({ '2026-12-27': 2, '2026-12-24': 1 }), unclear({ '2026-12-26': 1 }), unclear({ '2026-12-24': 1 })], ['2 are unclear. You find them under Sources.', 'One is unclear. You find it under Sources.', 'The newest one that fits is from Thursday, Dec 24.']);
    // Nothing read from those days is another answer than nothing that fits.
    assert.deepEqual(whyEmpty(1, { readByDay: { '2026-12-10': 5 }, newestOn: '2026-12-10' }, '2026-12-27'), { lines: ['The app has not read any job from these days yet.', 'The newest one that fits is from Thursday, Dec 10.'], byDay: '', instead: 30 });
    // An older saved copy does not know what was read, so nothing is claimed.
    assert.deepEqual(whyEmpty(1, {}, '2026-12-27'), { lines: [], byDay: '', instead: null });
    assert.deepEqual([readByDayOf(db, new Date('2026-12-27T15:00:00Z')), newestOn(jobs)], [{ '2026-12-10': 1, '2026-12-22': 1, '2026-12-26': 1 }, '2026-12-26']);
  });
  test('filters survive a trip through a web address, and junk is ignored', () => {
    const filters = { ...fromParams(new URLSearchParams()), days: 30, state: 'NJ', types: ['PRN', 'Part time'], hideTitle: true, sort: 'closing' };
    assert.deepEqual(fromParams(toParams(filters)), filters);
    const junk = fromParams(new URLSearchParams('days=9999&view=<script>&state=zz&sort=constructor'));
    assert.deepEqual([junk.days, junk.sort], [7, 'newest']);
  });
  test('the audit compares by requisition and explains misses', () => {
    const key = { date: '2026-12-22', timeZone: 'America/New_York', method: '', jobs: [
      { employer: 'testco', requisitionId: 'R-2', title: 'Formulary Strategy Lead', url: 'https://x.example.org/', postedOn: '2026-12-22', eligible: true, reason: '', evidence: [] },
      { employer: 'testco', requisitionId: 'R-99', title: 'Missing', url: 'https://x.example.org/R-99', postedOn: '2026-12-22', eligible: true, reason: '', evidence: [] },
    ] };
    const report = compareWithKey(db, key, new Date('2026-12-27T15:00:00Z'));
    assert.deepEqual([report.found, report.eligible, report.missed[0]!.cause], [1, 2, 'Not in the app’s copy of the employer’s list']);
    assert.equal(compareWithKey(db, { ...key, jobs: [] }).measured, false);
  });
  test('a sample can be drawn again with the same seed', () => {
    assert.deepEqual(sampleJobs(jobs, 2, 7).map((job) => job.id), sampleJobs(jobs, 2, 7).map((job) => job.id));
  });
});

describe('networks with a proxy', () => {
  test('the packaged scan command uses the proxy, and says so when the proxy refuses', async () => {
    const asked: string[] = [];
    const proxy = createServer();
    proxy.on('connect', (request, socket) => {
      asked.push(request.url!);
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const folder = mkdtempSync(join(tmpdir(), 'scout-proxy-'));
    try {
      const child = spawn('npm run -s scan -- --source prime-workday', {
        shell: true, cwd: ROOT,
        env: { ...process.env, DATABASE_PATH: join(folder, 'scout.db'), HTTPS_PROXY: address, https_proxy: address, NO_PROXY: '', no_proxy: '' },
      });
      let said = '';
      child.stdout.on('data', (part) => { said += part; });
      child.stderr.on('data', (part) => { said += part; });
      await new Promise((resolve) => child.on('close', resolve));
      assert.deepEqual([...new Set(asked)], ['primetherapeutics.wd1.myworkdayjobs.com:443'], said);
      // A refusal by the network is not tried over and over.
      assert.ok(asked.length <= 2, `asked ${asked.length} times`);
      assert.match(said, /network this app runs on does not allow connections to primetherapeutics/);
      assert.doesNotMatch(said, /EnvHttpProxyAgent|ExperimentalWarning/);
    } finally {
      proxy.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('schedule', () => {
  test('scans when nothing has run, then waits', async () => {
    const db = testDb();
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:00:00Z'), 0), { kind: 'scan' });
    await runScan(db, new FakeWorkday([]), '2026-12-27T15:00:00Z');
    assert.equal(whatIsDue(db, new Date('2026-12-27T20:00:00Z'), 0), null);
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T21:00:00Z'), 0), { kind: 'scan' });
  });
  describe('on a host that starts searches at odd times', () => {
    /** Goes through the times a start is offered and returns those that led to a search. */
    const used = (starts: string[], parts: Record<string, number> = {}) => {
      const db = testDb();
      return starts.filter((at) => {
        if (!shouldSearch(db, new Date(at))) return false;
        const later = (minutes: number) => new Date(Date.parse(at) + minutes * 60_000).toISOString();
        // A long one is cut off after 20 minutes and goes on at once.
        if (parts[at]) run(db, "INSERT INTO scans(trigger, started_at, finished_at, status) VALUES ('cli', ?, ?, 'interrupted'), ('cli', ?, ?, 'finished')", at, later(20), later(20.3), later(parts[at]));
        else run(db, "INSERT INTO scans(trigger, started_at, finished_at, status) VALUES ('cli', ?, ?, 'finished')", at, later(10));
        return true;
      });
    };
    test('every start GitHub gave between December 28 and 30 is used', () => {
      const given = ['2026-12-28T02:14:00Z', '2026-12-28T13:28:00Z', '2026-12-28T23:52:00Z', '2026-12-29T07:27:00Z', '2026-12-29T21:10:00Z', '2026-12-30T01:59:00Z', '2026-12-30T09:15:00Z'];
      assert.deepEqual(used(given, { '2026-12-29T21:10:00Z': 26 }), given);
    });
    test('an early start is left out when searches have kept their time', () => {
      const day = ['2026-12-28T03:00:00Z', '2026-12-28T09:00:00Z', '2026-12-28T12:30:00Z', '2026-12-28T13:55:00Z', '2026-12-28T14:00:00Z'];
      assert.deepEqual(used(day), ['2026-12-28T03:00:00Z', '2026-12-28T09:00:00Z', '2026-12-28T14:00:00Z']);
      // Right after a search nothing starts, not even after a long gap.
      assert.deepEqual(used(['2026-12-28T03:00:00Z', '2026-12-28T17:00:00Z', '2026-12-28T19:45:00Z']), ['2026-12-28T03:00:00Z', '2026-12-28T17:00:00Z']);
    });
    test('with a start every 15 minutes there are no more than five searches a day', () => {
      const week = Array.from({ length: 7 * 96 }, (_, n) => new Date(Date.parse('2026-12-28T00:08:00Z') + n * 900_000).toISOString());
      const searches = used(week);
      assert.ok(searches.length >= 28 && searches.length <= 35, String(searches.length));
      assert.ok(searches.every((at, n) => n === 0 || Date.parse(at) - Date.parse(searches[n - 1]!) >= 3 * 3_600_000));
    });
    test('one that is still running is left alone', () => {
      const db = testDb();
      run(db, "INSERT INTO scans(trigger, started_at) VALUES ('cli', '2026-12-28T08:00:00Z')");
      setMeta(db, 'scan_sign_of_life', '2026-12-28T14:55:00Z');
      assert.equal(shouldSearch(db, new Date('2026-12-28T15:00:00Z')), false);
    });
  });
  test('failed sources are tried again after a pause, a limited number of times', async () => {
    const db = testDb();
    const site = new FakeWorkday([]);
    site.fail = () => new Response('', { status: 500 });
    await runScan(db, site, '2026-12-27T15:00:00Z');
    assert.equal(whatIsDue(db, new Date('2026-12-27T15:10:00Z'), 0), null);
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:40:00Z'), 0), { kind: 'retry', sources: ['testco-workday'], links: [] });
    assert.equal(whatIsDue(db, new Date('2026-12-27T15:40:00Z'), 3), null);
  });
  test('a job approved during a scan gets its link checked soon, not at the next full scan', async () => {
    const db = testDb();
    await runScan(db, new FakeWorkday([{ req: 'R-1', title: 'Clinical Reviewer', description: PHARMD_REQUIRED, startDate: '2026-12-26' }]), '2026-12-27T15:00:00Z');
    assert.equal(whatIsDue(db, new Date('2026-12-27T15:40:00Z'), 0), null);
    run(db, "UPDATE postings SET link_state = 'unchecked'");
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:40:00Z'), 0), { kind: 'retry', sources: [], links: ['testco-workday'] });
  });
  test('a long scan that still shows signs of life is left alone, one cut off by a restart is started again', async () => {
    const db = testDb();
    run(db, "INSERT INTO scans(trigger, started_at) VALUES ('schedule', '2026-12-27T08:00:00Z')");
    setMeta(db, 'scan_sign_of_life', '2026-12-27T14:55:00Z');
    // Seven hours in and still working.
    assert.equal(whatIsDue(db, new Date('2026-12-27T15:00:00Z'), 0), null);
    await assert.rejects(runScan(db, new FakeWorkday([]), '2026-12-27T15:00:00Z'), ScanBusy);
    // Silent for twenty minutes.
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:15:00Z'), 0), { kind: 'scan' });
    await runScan(db, new FakeWorkday([]), '2026-12-27T15:15:00Z');
    assert.deepEqual(db.prepare('SELECT status FROM scans ORDER BY id').all().map((row: any) => row.status), ['interrupted', 'finished']);
  });
});

describe('a scan that was cut off', () => {
  test('can start again at once, and leaves out the career sites it had already read', async () => {
    const db = testDb();
    const site = new FakeWorkday([{ req: 'R-1', title: 'Clinical Reviewer', description: PHARMD_REQUIRED, startDate: '2026-12-26' }]);
    await runScan(db, site, '2026-12-27T15:00:00Z');
    // As if the program had been stopped after this career site and before the others.
    run(db, "UPDATE scans SET status = 'running', finished_at = NULL");
    setMeta(db, 'scan_sign_of_life', '2026-12-27T15:04:00Z');
    setMeta(db, 'scan_owner', JSON.stringify({ scan: 1, host: 'another-machine', pid: 1 }));
    const before = process.env.GITHUB_ACTIONS;
    try {
      // On GitHub the machine of a stopped run is gone for good.
      process.env.GITHUB_ACTIONS = 'true';
      assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:05:00Z'), 0), { kind: 'scan' });
      delete process.env.GITHUB_ACTIONS;
      assert.equal(whatIsDue(db, new Date('2026-12-27T15:05:00Z'), 0), null, 'a scan on another machine gets the benefit of the doubt');
    } finally {
      if (before === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = before;
    }
    setMeta(db, 'scan_owner', JSON.stringify({ scan: 1, host: hostname(), pid: 999_999_999 }));
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:05:00Z'), 0), { kind: 'scan' });

    assert.deepEqual((await runScan(db, site, '2026-12-27T15:05:00Z')).results, []);
    assert.equal(feedAt(db).length, 1);
    // Once that is finished, the next scan reads everything again.
    assert.equal((await runScan(db, site, '2026-12-27T21:05:00Z')).results.length, 1);
  });
  test('does not repeat the first look, and the schedule carries on at once', async () => {
    const db = testDb();
    const site = new FakeWorkday([{ req: 'R-1', title: 'Clinical Reviewer', description: PHARMD_REQUIRED, startDate: '2026-12-26' }]);
    const searches = () => site.requests.filter((request) => request.search).length;
    // The employer's own search works, but its full list breaks off, as when time runs out.
    let searching = true;
    site.fail = (path, method) => {
      if (method === 'POST' && path.endsWith('/jobs') && !searching) return new Response('busy', { status: 500 });
      return null;
    };
    const fetchAll = site.fetch;
    site.fetch = async (input, init = {}) => {
      searching = init.method !== 'POST' || Boolean((JSON.parse(String(init.body)) as { searchText?: string }).searchText);
      return fetchAll(input, init);
    };
    await runScan(db, site, '2026-12-27T15:00:00Z');
    assert.equal(feedAt(db).length, 1, 'found by the first look');
    const first = searches();
    assert.ok(first > 0);
    run(db, "UPDATE scans SET status = 'interrupted'");
    assert.deepEqual(whatIsDue(db, new Date('2026-12-27T15:05:00Z'), 0), { kind: 'scan' });
    site.fail = () => null;
    assert.equal((await runScan(db, site, '2026-12-27T15:05:00Z')).results[0]!.status, 'complete');
    assert.equal(searches(), first, 'no search was asked twice');
  });
  test('stops on time when asked to, and tells the next step on GitHub that there is more', async () => {
    const silent = createServer();
    silent.on('connect', () => {}); // Never answers, like a very slow site.
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    const folder = mkdtempSync(join(tmpdir(), 'scout-minutes-'));
    const output = join(folder, 'output');
    writeFileSync(output, '');
    try {
      const child = spawn('npm run -s scan -- --source prime-workday --minutes 0.04', {
        shell: true, cwd: ROOT,
        env: { ...process.env, DATABASE_PATH: join(folder, 'scout.db'), GITHUB_OUTPUT: output, HTTPS_PROXY: address, https_proxy: address, NO_PROXY: '', no_proxy: '' },
      });
      let said = '';
      child.stdout.on('data', (part) => { said += part; });
      assert.equal(await new Promise((resolve) => child.on('close', resolve)), 0, said);
      assert.match(said, /Stopped after 0\.04 minutes\. The same command continues/);
      assert.equal(readFileSync(output, 'utf8'), 'more=true\n');
      const db = openDb(join(folder, 'scout.db'));
      assert.equal(one(db, 'SELECT status FROM scans')!.status, 'interrupted');
      db.close();
    } finally {
      silent.closeAllConnections();
      silent.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test('on GitHub, a scheduled run only searches when that keeps to about one search every six hours, or the last one was cut off', async () => {
    const silent = createServer();
    silent.on('connect', () => {}); // Never answers, so a search that does start is stopped by its time limit.
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    const folder = mkdtempSync(join(tmpdir(), 'scout-due-'));
    const output = join(folder, 'output');
    const file = join(folder, 'scout.db');
    const answer = async (hoursAgo: number, status: string, before = hoursAgo + 6) => {
      const db = openDb(file);
      const [started, earlier] = [hoursAgo, before].map((hours) => new Date(Date.now() - hours * 3_600_000).toISOString());
      run(db, 'DELETE FROM source_scans');
      run(db, 'DELETE FROM scans');
      run(db, "INSERT INTO scans(trigger, started_at, finished_at, status) VALUES ('cli', ?, ?, 'finished'), ('cli', ?, ?, ?)", earlier!, earlier!, started!, started!, status);
      db.close();
      writeFileSync(output, '');
      const child = spawn('npm run -s scan -- --source prime-workday --minutes 0.04 --if-due', {
        shell: true, cwd: ROOT,
        env: { ...process.env, DATABASE_PATH: file, GITHUB_OUTPUT: output, HTTPS_PROXY: address, https_proxy: address, NO_PROXY: '', no_proxy: '' },
      });
      assert.equal(await new Promise((resolve) => child.on('close', resolve)), 0);
      return readFileSync(output, 'utf8').trim();
    };
    try {
      assert.equal(await answer(2, 'finished'), 'skip=true');
      assert.equal(await answer(4.8, 'finished_with_problems'), 'skip=true');
      assert.equal(await answer(5.2, 'finished_with_problems'), 'more=true', 'due');
      assert.equal(await answer(4.8, 'finished', 11.5), 'more=true', 'the search before came late');
      assert.equal(await answer(0.5, 'interrupted'), 'more=true', 'the rest is still to be read');
    } finally {
      silent.closeAllConnections();
      silent.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test('is read from the start when it is too old', async () => {
    const db = testDb();
    const site = new FakeWorkday([]);
    await runScan(db, site, '2026-12-27T03:00:00Z');
    run(db, "UPDATE scans SET status = 'interrupted'");
    assert.equal((await runScan(db, site, '2026-12-27T15:00:00Z')).results.length, 1);
  });
});

describe('free web page', () => {
  test('holds the jobs, uses only relative addresses and leaves out whole postings', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'scout-site-'));
    try {
      const db = openDb(join(folder, 'scout.db'));
      syncRegistry(db, TEST_REGISTRY);
      // The page is built with today's date, so the made-up job has to be recent whenever this test runs.
      const now = new Date();
      const day = (ago: number) => new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
      const secret = 'Zebra quartz jigsaw sphinx under the vexed waltz tonight.';
      await runScan(db, new FakeWorkday([{ req: 'R-1', title: 'Clinical Reviewer', description: `${PHARMD_REQUIRED}<p>${secret}</p>`, startDate: day(2) }], { today: day(0) }), now.toISOString());
      db.close();
      const out = join(folder, 'site');
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/build-site.ts', '--out', out], { cwd: ROOT, env: { ...process.env, DATABASE_PATH: join(folder, 'scout.db'), GITHUB_REPOSITORY: 'someone/pharmd-scout' } });
      let said = '';
      child.stderr.on('data', (part) => { said += part; });
      assert.equal(await new Promise((resolve) => child.on('close', resolve)), 0, said);
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      assert.match(page, /Clinical Reviewer/);
      assert.match(page, /<meta name="robots" content="noindex">/);
      assert.ok(!page.includes(secret));
      assert.doesNotMatch(page, /(?:src|href)="\//, 'an address from the top of the site breaks in a folder');
      assert.match(page, /https:\/\/github\.com\/someone\/pharmd-scout/);
      const manifest = JSON.parse(readFileSync(join(out, 'manifest.webmanifest'), 'utf8'));
      assert.deepEqual([manifest.start_url, manifest.scope, manifest.icons[0].src], ['./', './', './icons/icon-192.png']);
      assert.ok(existsSync(join(out, 'sw.js')) && existsSync(join(out, 'fonts', 'text.woff2')));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('stopping', () => {
  test('the app ends cleanly when its host asks it to stop', { skip: process.platform === 'win32' }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'scout-stop-'));
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.ts'], {
      cwd: ROOT, env: { ...process.env, PORT: '0', RUN_WORKER: '0', DATABASE_PATH: join(folder, 'scout.db') },
    });
    try {
      await new Promise<void>((resolve) => child.stdout.on('data', (part) => { if (String(part).includes('is running')) resolve(); }));
      child.kill('SIGTERM');
      assert.equal(await new Promise((resolve) => child.on('close', resolve)), 0);
    } finally {
      child.kill('SIGKILL');
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('server', () => {
  let server: Server;
  let base = '';
  before(async () => {
    server = createApp(testDb(), () => {});
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());
  test('serves the app and an empty feed', async () => {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy')!, /default-src 'none'/);
    assert.deepEqual((await (await fetch(`${base}/api/jobs`)).json() as any).jobs, []);
  });
  test('private pages refuse visitors who come through a proxy without the password', async () => {
    assert.equal((await fetch(`${base}/api/owner/status`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).status, 401);
    assert.equal((await fetch(`${base}/api/owner/status`)).status, 200);
  });
  test('changes from other sites are refused', async () => {
    assert.equal((await fetch(`${base}/api/owner/scan`, { method: 'POST', headers: { origin: 'https://evil.example.org' } })).status, 403);
  });
  test('guessing the password stops after a few tries, even from changing addresses', async () => {
    config.adminToken = 'test-only-password';
    const signIn = async (password: string, address: string) =>
      (await fetch(`${base}/api/owner/sign-in`, { method: 'POST', headers: { 'x-forwarded-for': address }, body: JSON.stringify({ password }) })).status;
    try {
      assert.equal(await signIn('test-only-password', '203.0.113.1'), 200);
      for (let i = 0; i < 8; i += 1) assert.equal(await signIn('wrong', '203.0.113.2'), 401);
      assert.equal(await signIn('test-only-password', '203.0.113.2'), 429);
      assert.equal(await signIn('test-only-password', '203.0.113.3'), 200);
      for (let i = 0; i < 92; i += 1) await signIn('wrong', `198.51.100.${i}`);
      assert.equal(await signIn('test-only-password', '203.0.113.4'), 429);
    } finally {
      config.adminToken = '';
    }
  });
  test('unknown addresses and file tricks return 404', async () => {
    assert.equal((await fetch(`${base}/../package.json`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
  });
});
