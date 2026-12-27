import { addDays, daysBetween, parseEmployerDate, parseRelativePosted, UNDATED } from '../dates.ts';
import { expectOk, HttpError, parseJsonBody } from '../http.ts';
import type { Connector, ConnectorContext, LinkCheck, ListedJob, ListOutcome, PostingIdentity, RawPosting } from './types.ts';
import { PostingGone, textOrNull } from './types.ts';

/**
 * Workday career sites answer a public JSON endpoint that their own pages use.
 *
 * Things that go wrong if you do not plan for them:
 * - A search never returns more than 2,000 results, however many jobs exist. Bigger employers are
 *   split by the site's own filters until each part fits.
 * - The total is only trustworthy on the first page. Later pages often say 0.
 * - A page holds at most 20 jobs.
 * - The list runs newest first, but neighbors can be a day or two out of order.
 * - endDate is the first day applications are closed, one day after the last day to apply.
 */
const PAGE = 20;
/** Pages read for each word in the first look. */
const SEARCH_PAGES = 5;
/** Days a list may be out of order and still count as newest first. */
const ORDER_SLIP = 2;

interface ListResponse {
  total?: number;
  jobPostings?: { title?: string; externalPath?: string; locationsText?: string; postedOn?: string; bulletFields?: string[] }[];
  facets?: Facet[];
}
interface Facet {
  facetParameter?: string;
  descriptor?: string;
  values?: (Facet & { id?: string; count?: number })[];
}
interface FlatFacet {
  parameter: string;
  values: { id: string; name: string; count: number }[];
}

type Applied = Record<string, string[]>;

const site = (context: ConnectorContext) => {
  const { host, tenant, site: name } = context.source.options as { host: string; tenant: string; site: string };
  return {
    api: `https://${host}/wday/cxs/${tenant}/${name}`,
    page: `https://${host}/${name}`,
    cap: (context.source.options.resultCap as number | undefined) ?? 2000,
  };
};

export function flattenFacets(facets: Facet[] | undefined): FlatFacet[] {
  const flat: FlatFacet[] = [];
  const visit = (facet: Facet) => {
    const values = (facet.values ?? []).filter((value) => value.id && typeof value.count === 'number');
    if (facet.facetParameter && values.length > 0) {
      flat.push({
        parameter: facet.facetParameter,
        values: values.map((value) => ({ id: value.id!, name: value.descriptor ?? value.id!, count: value.count! })),
      });
    }
    for (const value of facet.values ?? []) if (value.values) visit(value);
  };
  for (const facet of facets ?? []) visit(facet);
  return flat;
}

async function page(context: ConnectorContext, applied: Applied, offset: number, searchText = ''): Promise<ListResponse> {
  const { api } = site(context);
  const response = expectOk(
    await context.http.request(`${api}/jobs`, {
      method: 'POST',
      accept: 'application/json',
      json: { appliedFacets: applied, limit: PAGE, offset, searchText },
    }),
    'The job list',
  );
  const body = parseJsonBody<ListResponse>(response, 'The job list');
  if (!Array.isArray(body.jobPostings)) throw new HttpError('temporary', 'The job list came back in an unexpected form');
  return body;
}

const toListed = (context: ConnectorContext, row: NonNullable<ListResponse['jobPostings']>[number]): ListedJob => ({
  key: row.externalPath!,
  url: site(context).page + row.externalPath!,
  title: row.title ?? '',
  locationText: row.locationsText ?? '',
  requisitionId: requisitionFromPath(row.externalPath!),
  posted: parseRelativePosted(row.postedOn, context.today),
});

export const requisitionFromPath = (path: string): string | null => {
  const match = /_([A-Za-z]{0,6}-?\d[\w-]*?)(?:-\d{1,2})?$/.exec(decodeURIComponent(path));
  return match ? match[1]! : null;
};

export const workday: Connector = {
  async list(context): Promise<ListOutcome> {
    const { cap } = site(context);
    const jobs = new Map<string, ListedJob>();
    const notes: string[] = [];
    let complete = true;
    let reportedTotal: number | null = null;

    const collect = async (applied: Applied, depth: number, label: string): Promise<void> => {
      const first = await page(context, applied, 0);
      const total = first.total ?? Number.POSITIVE_INFINITY;
      if (depth === 0) reportedTotal = first.total ?? null;
      if (first.total === undefined) {
        complete = false;
        notes.push('The site did not say how many jobs it has.');
      }

      if (first.total !== undefined && total >= cap) {
        const choice = pickSplit(flattenFacets(first.facets), applied, total, cap);
        if (choice) {
          if (depth === 0) {
            reportedTotal = Math.max(total, choice.sum);
            notes.push(`The site shows at most ${cap.toLocaleString('en-US')} results at a time, so the list was read in ${choice.facet.values.length} parts.`);
          }
          for (const value of choice.facet.values) {
            if (value.count > 0) await collect({ ...applied, [choice.facet.parameter]: [value.id] }, depth + 1, value.name);
          }
          return;
        }
        complete = false;
        notes.push(`${label || 'The full list'} is over the site's ${cap.toLocaleString('en-US')}-result limit and could not be split further.`);
      }

      const seenHere = new Set<string>();
      let newestFirst = true;
      let oldest = -1;
      let oldPages = 0;
      for (let offset = 0, body = first; ; ) {
        const rows = body.jobPostings ?? [];
        let anyRecent = false;
        for (const row of rows) {
          if (!row.externalPath) continue;
          seenHere.add(row.externalPath);
          const listed = toListed(context, row);
          const { posted } = listed;
          // "30+ Days Ago" means more than 30.
          const age = posted.on ? daysBetween(posted.on, context.today) : posted.atLeastDaysOld === undefined ? -1 : posted.atLeastDaysOld + 1;
          if (age < oldest - ORDER_SLIP) newestFirst = false;
          oldest = Math.max(oldest, age);
          if (age <= context.windowDays) anyRecent = true;
          if (!jobs.has(row.externalPath)) jobs.set(row.externalPath, listed);
        }
        offset += PAGE;
        if (rows.length === 0 || offset >= Math.min(total, cap)) break;
        // Two whole pages past the window, so a small slip in the order cannot hide a recent job.
        oldPages = anyRecent ? 0 : oldPages + 1;
        if (newestFirst && oldPages >= 2) {
          notes.push(`Stopped at postings older than ${context.windowDays} days${label ? ` in ${label}` : ''}.`);
          return;
        }
        body = await page(context, applied, offset);
      }
      const expected = Math.min(total, cap);
      if (first.total !== undefined && seenHere.size < expected) {
        // Listings move between pages while we read. A tiny gap is churn, a bigger one is missed coverage.
        const gap = expected - seenHere.size;
        if (gap > Math.max(2, expected * 0.01)) {
          complete = false;
          notes.push(`${label || 'The list'} promised ${expected} jobs but showed ${seenHere.size}.`);
        }
      }
    };

    await collect({}, 0, '');
    return { jobs: [...jobs.values()], reportedTotal, complete, note: [...new Set(notes)].join(' ') };
  },

  async search(context, words): Promise<ListedJob[]> {
    const jobs = new Map<string, ListedJob>();
    for (const word of words) {
      let total = 0;
      for (let offset = 0; offset < SEARCH_PAGES * PAGE; offset += PAGE) {
        const body = await page(context, {}, offset, word);
        const rows = body.jobPostings ?? [];
        if (offset === 0) total = body.total ?? 0;
        // Results come best match first, not newest first, so old ones are skipped here instead of ending the search.
        for (const row of rows) if (row.externalPath && !jobs.has(row.externalPath)) jobs.set(row.externalPath, toListed(context, row));
        if (rows.length < PAGE || offset + PAGE >= total) break;
      }
    }
    return [...jobs.values()];
  },

  async detail(context, job): Promise<RawPosting> {
    const { api } = site(context);
    const response = await context.http.request(api + job.key, { accept: 'application/json' });
    return readWorkdayDetail(context, response.status, response.text, job.url);
  },

  async isOpen(context, posting: PostingIdentity): Promise<LinkCheck> {
    const { api, page: publicSite } = site(context);
    const response = await context.http.request(api + posting.listingKey, { accept: 'application/json' });
    const base = { url: publicSite + posting.listingKey, finalUrl: response.finalUrl, httpStatus: response.status };
    try {
      const detail = readWorkdayDetail(context, response.status, response.text, posting.url);
      if (posting.requisitionId && detail.requisitionId && detail.requisitionId !== posting.requisitionId) {
        return { ...base, state: 'mismatch', note: `The link now shows requisition ${detail.requisitionId}` };
      }
      return detail.open === false
        ? { ...base, state: 'closed', note: 'The employer has stopped taking applications' }
        : { ...base, state: 'open', note: 'The hiring system shows this requisition as open' };
    } catch (error) {
      if (error instanceof PostingGone) return { ...base, state: 'closed', note: error.message };
      throw error;
    }
  },
};

/** Picks the filter that splits an oversized list into the smallest parts while still covering every job. */
export function pickSplit(facets: FlatFacet[], applied: Applied, total: number, cap: number): { facet: FlatFacet; sum: number } | null {
  const options = facets
    .filter((facet) => !(facet.parameter in applied) && facet.values.length > 1)
    .map((facet) => ({
      facet,
      sum: facet.values.reduce((sum, value) => sum + value.count, 0),
      largest: Math.max(...facet.values.map((value) => value.count)),
    }))
    .filter((option) => option.sum >= total && option.largest < option.sum);
  if (options.length === 0) return null;
  const fits = (option: { largest: number }) => (option.largest < cap ? 0 : 1);
  options.sort((a, b) => fits(a) - fits(b) || a.facet.values.length - b.facet.values.length || a.largest - b.largest);
  const best = options[0]!;
  return { facet: best.facet, sum: best.sum };
}

const lastDay = (firstClosedDay: string | null): string | null => (firstClosedDay ? addDays(firstClosedDay, -1) : null);

/** Reads one Workday posting. Also used for employer data captured through a browser. */
export function readWorkdayDetail(context: ConnectorContext, status: number, text: string, url: string): RawPosting {
  if (status === 404 || status === 410) throw new PostingGone();
  let body: Record<string, any> | null = null;
  try {
    body = JSON.parse(text) as Record<string, any>;
  } catch {
    body = null;
  }
  const info = body?.jobPostingInfo as Record<string, any> | undefined;
  if (!info) {
    // A withdrawn posting comes back as an error object, sometimes with a success status.
    if (body?.errorCode && [200, 403, 404, 410].includes(Number(body.httpStatus ?? status))) throw new PostingGone();
    if (status === 401 || status === 403) throw new HttpError('blocked', `The posting refused access (${status})`, status);
    throw new HttpError('temporary', `The posting answered ${status} without job data`, status);
  }
  const exact = parseEmployerDate(info.startDate, context.timeZone);
  const relative = parseRelativePosted(info.postedOn, context.today);
  const countries = [info.country?.descriptor, info.jobRequisitionLocation?.country?.descriptor]
    .map(textOrNull)
    .filter((name): name is string => name !== null);
  return {
    requisitionId: textOrNull(info.jobReqId),
    title: textOrNull(info.title) ?? '',
    url: textOrNull(info.externalUrl) ?? url,
    descriptionHtml: typeof info.jobDescription === 'string' ? info.jobDescription : '',
    locations: [info.location, ...(Array.isArray(info.additionalLocations) ? info.additionalLocations : [])]
      .map(textOrNull)
      .filter((name): name is string => name !== null),
    countries: [...new Set(countries)],
    workTypeLabel: textOrNull(info.remoteType),
    employmentLabel: textOrNull(info.timeType),
    posted: exact.on ? exact : relative.on ? relative : UNDATED,
    closesOn: lastDay(parseEmployerDate(info.endDate, context.timeZone).on),
    open: info.posted === false || info.canApply === false ? false : info.canApply === true ? true : null,
  };
}
