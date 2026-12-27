import { placeKind } from '../classify/places.ts';
import { addDays, parseEmployerDate } from '../dates.ts';
import { tidy } from '../html.ts';
import { expectOk, HttpError, parseJsonBody } from '../http.ts';
import { HOME, readingOrder, sitemap, SAYS_REMOTE, WORK_TYPE_FIELDS } from './sitemap.ts';
import type { Connector, ConnectorContext, ListedJob, ListOutcome, RawPosting } from './types.ts';
import { asList, textOrNull } from './types.ts';

/**
 * Careers sites built on Phenom. Their search page asks the site for jobs at "/widgets". The answer has the day the
 * hiring system posted each job and every place it is open to, so old jobs and jobs abroad need no visit of their own.
 *
 * Things that go wrong if you do not plan for them:
 * - The list these sites publish for search engines is not complete. Some name jobs twice and leave others out: 70 of
 *   990 were missing at Cencora and a quarter of all jobs at CVS.
 * - The same happens here when the answer is sorted by posting day. Many jobs share a day, and they trade places
 *   between one page and the next. The moment a job was created differs, so that order leaves nothing out.
 * - One answer holds at most 500 jobs, and the site does not go past the first 10,000. Longer lists are read by category.
 */
const PAGE = 500;
const REACH = 9500;
/** Pages opened in the first look at one site. */
const FIRST_LOOK = 400;

interface Question {
  from?: number;
  words?: string;
  only?: Record<string, string[]>;
  /** Newest posting day first, for a search that reads one page. */
  byPostingDay?: boolean;
}
interface Answer {
  total: number;
  jobs: Record<string, any>[];
  categories: Record<string, number>;
}

/** The site's own address for one country and language, such as https://careers.example.com/us/en. */
const site = (context: ConnectorContext) => {
  const base = String(context.source.options.site).replace(/\/$/, '');
  const { origin, pathname } = new URL(base);
  const [, country, language] = pathname.split('/');
  return { base, origin, country: country || 'us', language: language || 'en', page: Number(context.source.options.pageSize ?? PAGE), reach: Number(context.source.options.reach ?? REACH) };
};

async function ask(context: ConnectorContext, { from = 0, words = '', only = {}, byPostingDay = false }: Question): Promise<Answer> {
  const { origin, country, language, page } = site(context);
  const response = expectOk(
    await context.http.request(`${origin}/widgets`, {
      method: 'POST',
      accept: 'application/json',
      maxBytes: 60_000_000,
      json: {
        lang: `${language}_${country}`, country, deviceType: 'desktop', siteType: 'external', pageName: 'search-results', pageId: 'page20', ddoKey: 'refineSearch',
        jobs: true, counts: true, all_fields: ['category'], selected_fields: only, keywords: words, from, size: page,
        sort: { order: 'desc', field: byPostingDay ? 'postedDate' : 'dateCreated' }, sortBy: '',
        subsearch: '', global: true, clearAll: false, jdsource: 'facets', isSliderEnable: false, locationData: {},
      },
    }),
    'The job list',
  );
  const found = parseJsonBody<Record<string, any>>(response, 'The job list').refineSearch;
  if (typeof found?.totalHits !== 'number' || !Array.isArray(found.data?.jobs)) throw new HttpError('temporary', 'The job list came back in an unexpected form');
  const categories = asList<any>(found.data.aggregations).find((facet) => facet?.field === 'category')?.value;
  return { total: found.totalHits, jobs: found.data.jobs.map(needed), categories: categories && typeof categories === 'object' ? categories : {} };
}

/** An answer holds far more about each job than the app needs, and a long list has to fit in memory. */
const KEPT = ['jobSeqNo', 'jobId', 'reqId', 'title', 'postedDate', 'multi_location', 'cityStateCountry', 'location', 'country', ...WORK_TYPE_FIELDS];
const needed = (job: Record<string, any> | null): Record<string, any> => Object.fromEntries(KEPT.filter((field) => job?.[field] != null).map((field) => [field, job![field]]));

/** Every job behind one question, a page at a time. */
async function readAll(context: ConnectorContext, first: Answer, question: Question, into: Map<string, Record<string, any>>): Promise<void> {
  const { page, reach } = site(context);
  for (let from = 0, answer = first; ; ) {
    for (const job of answer.jobs) if (job?.jobSeqNo) into.set(String(job.jobSeqNo), job);
    from += page;
    if (answer.jobs.length === 0 || from >= Math.min(first.total, reach)) return;
    answer = await ask(context, { ...question, from });
  }
}

/** The way these sites write a title in an address: "Director, Payer Relations" becomes "Director-Payer-Relations". */
const inAddress = (title: string): string => title.replace(/[^\p{L}\p{N}—]+/gu, '-').replace(/^-+|-+$/g, '') || 'job';

const placesOf = (job: Record<string, any>): string[] => {
  const named = [...asList<any>(job.multi_location), job.cityStateCountry, job.location, job.country].map(textOrNull).filter((place): place is string => place !== null).map(tidy);
  return [...new Set(named)];
};

const labelOf = (job: Record<string, any>): string => WORK_TYPE_FIELDS.map((field) => textOrNull(job[field])).find((label) => label !== null) ?? '';

/** Who goes first: 0 says remote, 1 does not say, 2 says something else, such as on-site. In the end every job is read. */
function turnOf(job: Record<string, any>): number {
  const label = labelOf(job);
  if (SAYS_REMOTE.test(String(job.title ?? ''))) return 0;
  if (/\bno[nt]?\b/i.test(label)) return 2;
  // "Remote/Hybrid" can mean either.
  if (/hybrid/i.test(label)) return HOME.test(label) ? 1 : 2;
  if (HOME.test(label) || placesOf(job).some((place) => HOME.test(place))) return 0;
  return label ? 2 : 1;
}

function toListed(context: ConnectorContext, job: Record<string, any>): ListedJob {
  const { base } = site(context);
  const title = tidy(String(job.title ?? ''));
  const id = textOrNull(context.source.options.addressHas === 'sequence' ? job.jobSeqNo : job.jobId ?? job.reqId) ?? String(job.jobSeqNo);
  const url = `${base}/job/${id}/${inAddress(title)}`;
  return { key: url, url, title, locationText: placesOf(job).join('; '), requisitionId: textOrNull(job.jobId ?? job.reqId), posted: parseEmployerDate(job.postedDate, context.timeZone) };
}

interface Found {
  jobs: Record<string, any>[];
  outcome: ListOutcome;
}
/** The list is read once per scan, for the first look and for the full read. */
const lists = new WeakMap<ConnectorContext, Found>();

async function everyJob(context: ConnectorContext): Promise<Found> {
  const known = lists.get(context);
  if (known) return known;
  const { reach } = site(context);
  const all = new Map<string, Record<string, any>>();
  const first = await ask(context, {});
  // Jobs come and go while the list is read. A bigger gap means some were not seen.
  const allSeen = () => first.total - all.size <= Math.max(2, first.total * 0.002);
  let note = '';
  if (first.total > reach) {
    const categories = Object.keys(first.categories);
    for (const category of categories) {
      const only = { category: [category] };
      await readAll(context, await ask(context, { only }), { only }, all);
    }
    note = `The site shows at most ${reach.toLocaleString('en-US')} jobs at a time, so the list was read in ${categories.length} parts.`;
  }
  // Also catches jobs that are in no category.
  if (all.size < first.total) await readAll(context, first, {}, all);
  const complete = allSeen();
  if (!complete) note = [note, `The site has ${first.total.toLocaleString('en-US')} jobs and showed ${all.size.toLocaleString('en-US')} of them.`].filter(Boolean).join(' ');
  const jobs = [...all.values()];
  if (jobs.length === 0) throw new HttpError('temporary', 'The site listed no jobs');
  const inTurn = jobs
    .map((job) => ({ listed: toListed(context, job), turn: turnOf(job) * 10 - readingOrder(String(job.title ?? '')) }))
    .sort((a, b) => a.turn - b.turn || (b.listed.posted.on ?? '').localeCompare(a.listed.posted.on ?? ''))
    .map(({ listed }) => listed);
  const found = { jobs, outcome: { jobs: inTurn, reportedTotal: first.total, complete, note } };
  lists.set(context, found);
  return found;
}

export const phenom: Connector = {
  async list(context): Promise<ListOutcome> {
    return (await everyJob(context)).outcome;
  },

  /** Recent jobs that say they are remote, whatever the title, and jobs whose text names a pharmacy credential. */
  async search(context, words): Promise<ListedJob[]> {
    const { jobs } = await everyJob(context);
    const cutoff = addDays(context.today, -context.windowDays);
    const named = new Set<string>();
    // "Pharmacist" alone brings up every hospital and store. The full read gets to those.
    const credentials = [...new Set(words.map((word) => word.replace(/\s+remote$/i, '')))].filter((word) => !/^pharmacist$/i.test(word));
    for (const word of credentials) {
      for (const job of (await ask(context, { words: /\s/.test(word) ? `"${word}"` : word, byPostingDay: true })).jobs) named.add(String(job.jobSeqNo));
    }
    return jobs
      .map((job) => ({ listed: toListed(context, job), turn: turnOf(job), credential: named.has(String(job.jobSeqNo)), title: readingOrder(String(job.title ?? '')) }))
      .filter(({ listed, turn, credential }) => (listed.posted.on ?? context.today) >= cutoff && placeKind(listed.locationText) !== 'foreign' && (turn === 0 || (turn === 1 && credential)))
      .sort((a, b) => Number(b.credential) - Number(a.credential) || a.turn - b.turn || b.title - a.title || (b.listed.posted.on ?? '').localeCompare(a.listed.posted.on ?? ''))
      .slice(0, FIRST_LOOK)
      .map(({ listed }) => listed);
  },

  detail: async (context, job) => withListedPlaces(await sitemap.detail(context, job), job),
  fromPage: (context, html, job) => withListedPlaces(sitemap.fromPage!(context, html, job), job),
};

/** One site's page data turns "Remote United States of America" into a group of islands. The list has the employer's own label. */
function withListedPlaces(raw: RawPosting, job: ListedJob): RawPosting {
  const remote = job.locationText.split('; ').filter((place) => HOME.test(place));
  return raw.locations.some((place) => HOME.test(place)) ? raw : { ...raw, locations: [...remote, ...raw.locations] };
}
