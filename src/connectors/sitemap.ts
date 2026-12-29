import { ABROAD, countryName, placeKind } from '../classify/places.ts';
import type { Posted } from '../dates.ts';
import { addDays, parseEmployerDate, UNDATED } from '../dates.ts';
import { decodeEntities, findJobPosting, htmlToBlocks, pageHeading, pageText, scriptObject, tidy } from '../html.ts';
import { expectOk, HttpError } from '../http.ts';
import { closureNotice } from '../notices.ts';
import type { Connector, ConnectorContext, ListedJob, ListOutcome, RawPosting } from './types.ts';
import { asList, PostingGone, textOrNull } from './types.ts';

/**
 * Many career sites (Radancy, Phenom, iCIMS and others) publish a sitemap for search engines and put
 * schema.org JobPosting data on each job page. Reading those two is the approach site owners invite,
 * and it works when robots.txt closes the site's own search pages.
 *
 * Some pages leave that data out. If the registry describes where the visible page prints the requisition,
 * date and job text ("visible"), the page itself is read instead.
 */
interface VisibleRules {
  /** The title is the line right before the first line that matches this. Without it, the main heading is the title. */
  titleBefore?: string;
  requisition: string;
  posted: string;
  location?: string;
  country?: string;
  employment?: string;
  /** The job text starts after the first line that matches this… */
  start: string;
  /** …skips any lines right after it that match this, such as share buttons… */
  skip?: string;
  /** …and stops before the next line that matches this. */
  end: string;
  /** Facts printed outside the job text that belong with it, such as "Travel: 25%". */
  facts?: string[];
}

/**
 * Facts the page prints and its search-engine data leaves out. Each is a pattern whose first group is the value
 * ("onPage" in the registry).
 */
interface PrintedFacts {
  requisition?: string;
  workType?: string;
  employment?: string;
  /** Used when the page data names no place. */
  location?: string;
  /** The employer's own list of places, separated by semicolons. It replaces the page data, where a map turned "Remote" into a town. */
  places?: string;
  /** Whole lines that belong with the job text, such as "Salary $66900 - $86460 / year". */
  facts?: string[];
}

/** What the hiring system itself recorded about a job. */
export interface SystemRecord {
  posted: unknown;
  workType: string | null;
  /** The town the search-engine data shows, and the employer's own label for that place when it says "remote" or "home". */
  remotePlaces: { town: string; label: string }[];
  /** False when the hiring system says the job is closed. */
  open: boolean;
  applyUrl: string | null;
}

/** Words in a page's address that make it worth reading first. Every other page is still read after these. */
const WORTH_READING_FIRST =
  /pharm-?d\b|pharmacist|pharmacy|infusion|\brph\b|formular|medication|\bdrug|\bmtm\b|\bpbm\b|prior-auth|utilization|managed-care|market-access|payer|rebate|medical-(?:affairs|information|writ|scien|communic|director|liaison|review)|health-outcomes|\bheor\b|evidence|pharmacovig|safety|regulatory|clinical-(?:program|consult|account|strateg|review|editor|content|informatic|operations|manager|director)|therapeutic|residen|fellow/i;
export const SAYS_REMOTE = /\b(?:remote|virtual|telework|telecommut\w*|work-(?:from|at)-home|home-based|nationwide)\b/i;
const ROUTINE = /technician|\bintern\b|cashier|driver|clerk|courier|warehouse|store|sales|\brn\b|nurse/i;
const FIRST_LOOK = 150;

/** Points for words that make a title or an address worth reading before others. Nothing is left out because of them. */
export const readingOrder = (words: string): number => {
  const dashed = words.replace(/\s+/g, '-');
  return (WORTH_READING_FIRST.test(dashed) ? 1 : 0) - (ROUTINE.test(dashed) ? 1 : 0);
};

/** The list is read once per scan, for the first look and for the full read. */
const listed = new WeakMap<ConnectorContext, ListOutcome>();

export const sitemap: Connector = {
  /** Most of these sites have no search the app may use, so the words in each page's address are used instead. */
  async search(context, words): Promise<ListedJob[]> {
    const { jobs } = await sitemap.list(context);
    const hits = await bySearching(context, words);
    // The full read visits these too.
    const known = new Set(jobs.map(({ key }) => key));
    jobs.push(...hits.filter(({ key }) => !known.has(key)));
    if (jobs.length > known.size) jobs.sort((a, b) => trailingNumber(b.url) - trailingNumber(a.url));
    const named = new Set(hits.map(({ key }) => key));
    const ranked = jobs
      .filter((job) => (job.posted.atLeastDaysOld ?? 0) < context.windowDays)
      .map((job) => {
        const address = addressWords(job.url);
        return { job, points: readingOrder(address) + (SAYS_REMOTE.test(address) ? 1 : 0) + (named.has(job.key) ? 1 : 0) };
      });
    return ranked.filter(({ points }) => points > 0).sort((a, b) => b.points - a.points).slice(0, FIRST_LOOK).map(({ job }) => job);
  },

  async list(context): Promise<ListOutcome> {
    const known = listed.get(context);
    if (known) return known;
    const { sitemaps, jobUrlPattern, idPattern, dated, pages } = context.source.options as { sitemaps: string[]; jobUrlPattern: string; idPattern?: string; dated?: boolean; pages?: string };
    const isJob = new RegExp(jobUrlPattern, 'i');
    const jobs = new Map<string, ListedJob>();
    const queue = [...sitemaps];
    const read = new Set<string>();
    const failures: string[] = [];

    while (queue.length > 0 && read.size < 60) {
      const url = queue.shift()!;
      if (read.has(url)) continue;
      read.add(url);
      try {
        const response = expectOk(await context.http.request(url, { accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5', maxBytes: 60_000_000 }), 'The sitemap');
        for (const entry of response.text.matchAll(/<(url|sitemap)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
          const loc = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/i.exec(entry[2]!);
          if (!loc) continue;
          const link = decodeEntities(loc[1]!);
          if (entry[1]!.toLowerCase() === 'sitemap') queue.push(link);
          else if (isJob.test(link)) {
            const id = idPattern ? new RegExp(idPattern, 'i').exec(link)?.[1] ?? null : null;
            const modified = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/i.exec(entry[2]!)?.[1] ?? '';
            // Some sites stamp every page with today's date. Only a real change date says anything about age: a page
            // last changed 40 days ago was posted at least 40 days ago.
            // One day is taken off, because the site's clock can be in another time zone.
            const age = dated && modified ? Math.floor((Date.parse(context.today) - Date.parse(modified.slice(0, 10))) / 86_400_000) - 1 : null;
            jobs.set(link, {
              key: link, url: link, title: '', locationText: dated ? modified : '', requisitionId: id,
              posted: age !== null && age > 0 ? { ...UNDATED, atLeastDaysOld: age } : UNDATED,
            });
          }
        }
      } catch (error) {
        if (read.size === 1) throw error;
        failures.push((error as Error).message);
      }
    }
    if (jobs.size === 0) throw new HttpError('temporary', 'The sitemap listed no job pages');
    // Some lists stop at a round number, whatever the site really has. Then the site's own pages are read as well.
    let cut = jobs.size % 500 === 0;
    if (cut && pages) {
      const all = await fromPages(context, pages, MOST_PAGES);
      for (const job of all.jobs) if (!jobs.has(job.key)) jobs.set(job.key, job);
      cut = !all.complete;
    }
    // The freshest jobs are read first in case a scan has to stop early. Where pages carry no real date, newer ones have higher numbers.
    const newestFirst = [...jobs.values()].sort((a, b) => (dated ? b.locationText.localeCompare(a.locationText) : 0) || trailingNumber(b.url) - trailingNumber(a.url));
    const outcome: ListOutcome = {
      jobs: newestFirst,
      reportedTotal: jobs.size,
      complete: failures.length === 0 && queue.length === 0 && !cut,
      note: [failures.length > 0 ? `${failures.length} sitemap part(s) could not be read.` : '', cut ? `The list this site publishes stops at ${jobs.size.toLocaleString('en-US')} jobs, so others are missing.` : ''].filter(Boolean).join(' '),
    };
    listed.set(context, outcome);
    return outcome;
  },

  async detail(context, job): Promise<RawPosting> {
    const response = await context.http.request(context.source.options.detailSuffix ? job.url + context.source.options.detailSuffix : job.url);
    if (response.status === 404 || response.status === 410) throw new PostingGone();
    expectOk(response, 'The job page');
    return readJobPage(context, response.text, job.url, job.requisitionId);
  },

  fromPage: (context, html, job) => readJobPage(context, html, job.url, job.requisitionId),
};

/** Pages of a site's own job list that one scan reads, and pages of answers for each word searched there. */
const MOST_PAGES = 150;
const SEARCH_PAGES = 3;

/** Job links on the pages of a site's own list or search. The address has "{page}" where the page number goes. */
async function fromPages(context: ConnectorContext, address: string, most: number): Promise<{ jobs: ListedJob[]; complete: boolean }> {
  const { jobUrlPattern, idPattern, sitemaps } = context.source.options as { jobUrlPattern: string; idPattern?: string; sitemaps: string[] };
  const isJob = new RegExp(jobUrlPattern, 'i');
  const jobs = new Map<string, ListedJob>();
  for (let page = 1, last = 1; page <= last; page += 1) {
    if (page > most) return { jobs: [...jobs.values()], complete: false };
    const from = new URL(address.replace('{page}', String(page)), sitemaps[0]).href;
    const response = expectOk(await context.http.request(from, { maxBytes: 40_000_000 }), 'The job list');
    last = Number(/data-total-pages="(\d+)"/i.exec(response.text)?.[1] ?? 1);
    for (const [, link] of response.text.matchAll(/\bhref="([^"]+)"/gi)) {
      const url = new URL(decodeEntities(link!), from).href;
      if (isJob.test(url)) jobs.set(url, { key: url, url, title: '', locationText: '', requisitionId: idPattern ? new RegExp(idPattern, 'i').exec(url)?.[1] ?? null : null, posted: UNDATED });
    }
  }
  return { jobs: [...jobs.values()], complete: true };
}

/** What the site's own search finds, where its rules let the app use it ("words" in the registry). */
async function bySearching(context: ConnectorContext, words: string[]): Promise<ListedJob[]> {
  const address = context.source.options.words as string | undefined;
  if (!address) return [];
  const found = new Map<string, ListedJob>();
  for (const word of words) for (const job of (await fromPages(context, address.replace('{word}', encodeURIComponent(word)), SEARCH_PAGES)).jobs) found.set(job.key, job);
  return [...found.values()];
}

/** The readable part of a job page's address, such as "/clinical-pharmacist-remote/". */
const addressWords = (url: string): string => decodeURIComponent(new URL(url).pathname.replace(/%(?![0-9a-f]{2})/gi, '%25'));

/** The place in an address such as "/job/united-states/pharmacist/…", for sites that leave it out of the page data. */
function placeInAddress(context: ConnectorContext, url: string): string {
  const { placePattern } = context.source.options as { placePattern?: string };
  const place = placePattern ? new RegExp(placePattern, 'i').exec(new URL(url).pathname)?.[1] : undefined;
  return place ? decodeURIComponent(place).split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : '';
}

/**
 * "Date posted: 12/04/2026". Some sites put the day of the last change in their search-engine data and print the real
 * day on the page. The registry says which, and whether the site writes the day before the month ("printsDate").
 */
function printedDate(context: ConnectorContext, html: string): Posted {
  const order = context.source.options.printsDate as 'month first' | 'day first' | undefined;
  if (!order) return UNDATED;
  const words = /\b(?:date posted|posting date|posted on)\s*:?\s+(\d{1,2}\/\d{1,2}\/\d{4}|[a-z]{3,9}\.?\s\d{1,2},\s\d{4})/i.exec(pageText(html))?.[1];
  return parseEmployerDate(order === 'day first' ? words?.replace(/^(\d+)\/(\d+)\//, '$2/$1/') : words, context.timeZone);
}

/** The first date an employer gives counts. A later one is a refresh. */
const earliest = (...dates: Posted[]): Posted => dates.filter((date) => date.on).sort((a, b) => a.on!.localeCompare(b.on!))[0] ?? UNDATED;

export const trailingNumber = (url: string): number => Number(/(\d{3,})\D*$/.exec(url)?.[1] ?? 0);

/** The address of the employer's application form for one requisition, if the page links to it. */
export function applyLink(options: Record<string, any>, html: string, requisitionId: string | null): string | null {
  if (!options.applyPattern || !requisitionId) return null;
  const pattern = new RegExp(String(options.applyPattern).replace('{requisition}', requisitionId.replace(/[^A-Za-z0-9-]/g, '\\$&')), 'i');
  return pattern.exec(decodeEntities(html))?.[0] ?? null;
}

/** Reads the job from what the page shows, for sites that leave out the search-engine data. */
export function readVisible(context: ConnectorContext, html: string, url: string): RawPosting | null {
  const rules = context.source.options.visible as VisibleRules | undefined;
  if (!rules) return null;
  const lines = htmlToBlocks(html);
  let from = lines.findIndex((line) => new RegExp(rules.start, 'i').test(line.text));
  const find = (pattern: string | undefined, within = lines): string | null => {
    if (!pattern) return null;
    for (const line of within) {
      const match = new RegExp(pattern, 'i').exec(line.text);
      if (match) return tidy(match[1] ?? match[0]);
    }
    return null;
  };
  const requisitionId = find(rules.requisition);
  const top = rules.titleBefore ? lines.findIndex((line) => new RegExp(rules.titleBefore!, 'i').test(line.text)) : -1;
  const title = top > 0 ? tidy(lines[top - 1]!.text) : pageHeading(html);
  if (!requisitionId || !title || from < 0) return null;
  while (rules.skip && lines[from + 1] && new RegExp(rules.skip, 'i').test(lines[from + 1]!.text)) from += 1;
  const until = lines.findIndex((line, index) => index > from && new RegExp(rules.end, 'i').test(line.text));
  const facts = (rules.facts ?? []).map((pattern) => find(pattern)).filter((fact): fact is string => fact !== null);
  const body = lines.slice(from + 1, until < 0 ? undefined : until);
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  // Places and job types count only above the job text. "Location: remote" further down is part of the text.
  const above = lines.slice(0, from + 1);
  const location = find(rules.location, above);
  const country = find(rules.country, above);
  return {
    requisitionId, title, url,
    descriptionHtml: [...facts.map((fact) => `<p>${escape(fact)}</p>`), ...body.map((line) => (line.kind === 'heading' ? `<h3>${escape(line.text)}</h3>` : line.kind === 'bullet' ? `<li>${escape(line.text)}</li>` : `<p>${escape(line.text)}</p>`))].join(''),
    locations: [location, location ? null : country].filter((label): label is string => Boolean(label)),
    countries: country ? [country] : [],
    workTypeLabel: null,
    employmentLabel: find(rules.employment, above),
    posted: parseEmployerDate(find(rules.posted), context.timeZone),
    closesOn: null,
    open: null,
  };
}

export const WORK_TYPE_FIELDS = ['remote', 'remoteType', 'remoteTypeValue', 'workplace', 'workplaceType', 'workLocationType', 'locationType', 'isRemote'];
export const HOME = /\b(?:remote|home|virtual|telework|telecommut\w*|nationwide)\b/i;

/** "Yes" in a field called "remote" means remote. "No" and "Other" do not say what the job is instead, so they count as not stated. */
function workTypeOf(value: unknown): string | null {
  if (value === true || (typeof value === 'string' && /^(?:yes|true|y)$/i.test(value.trim()))) return 'Remote: yes';
  return typeof value === 'string' && /\b(?:remote|home|virtual|hybrid|on-?site|office|field)\b/i.test(value) && !/\bno[nt]?\b/i.test(value) ? tidy(value) : null;
}

const listOf = (value: unknown): any[] => {
  if (typeof value !== 'string') return asList(value as any);
  try {
    return asList(JSON.parse(value));
  } catch {
    return [];
  }
};

const recordOf = (html: string): Record<string, any> | null => {
  const job = scriptObject(html, 'phApp.ddo')?.jobDetail?.data?.job;
  return job && typeof job === 'object' && textOrNull(job.title) ? job : null;
};

/**
 * What the page says about the job, in the form search engines use. Phenom sites add that form a day or more after a
 * job goes up, and it lags behind when the employer edits the job. Their own record holds the same text, place and
 * number, and it is what people see on the page. So its words win.
 */
export function jobData(html: string): Record<string, any> | null {
  const data = findJobPosting(html);
  const job = recordOf(html);
  if (!job || !textOrNull(job.description)) return data;
  if (data) return { ...data, title: job.title, description: job.description };
  const places = listOf(job.multi_location).filter((place) => place && typeof place === 'object');
  return {
    title: job.title, description: job.description, identifier: textOrNull(job.jobId) ?? textOrNull(job.reqId), datePosted: job.postedDate, employmentType: job.type,
    jobLocation: (places.length > 0 ? places : [job]).map((place) => ({ address: { addressLocality: place.city, addressRegion: place.state, addressCountry: place.country } })),
  };
}

/**
 * Careers sites built on Phenom keep the hiring system's record of the job in the page, for their own scripts.
 * It has the date the job was posted, where the search-engine data has the day the site last picked it up, and it
 * has the work type and the real location label, where the search-engine data shows a town.
 */
export function systemRecord(html: string): SystemRecord | null {
  const job = recordOf(html);
  if (!job) return null;
  const remotePlaces = [job, ...listOf(job.multi_location), ...listOf(job.primaryLocs), ...listOf(job.remainingLocs)].flatMap((place) => {
    const town = textOrNull(place?.cityState) ?? textOrNull(place?.city);
    // Lilly files "US: USA Remote" under a number that ends in "US_Remote" and a made-up town, "Remote, Indiana".
    const label = textOrNull(place?.locationName) ?? (/(?:^|[_\s-])USA?[_\s-]+Remote$/i.test(String(place?.locationId ?? '')) ? 'US Remote' : null);
    return town && label && HOME.test(label) ? [{ town: tidy(town), label: tidy(label) }] : [];
  });
  return {
    posted: job.postedDate ?? null,
    workType: WORK_TYPE_FIELDS.map((field) => workTypeOf(job[field])).find((value) => value !== null) ?? null,
    remotePlaces,
    open: ![job.postingStatus, job.reqStatus, job.jobStatus].some((status) => /closed|filled|expired|cancel|unposted|inactive/i.test(String(status ?? ''))),
    applyUrl: textOrNull(job.applyUrl),
  };
}

/** Reads a career page into the common shape: its JobPosting data first, else what the page shows. */
export function readJobPage(context: ConnectorContext, html: string, url: string, knownId: string | null): RawPosting {
  const data = jobData(html);
  if (!data) {
    const visible = readVisible(context, html, url);
    if (visible) return visible;
    // The page loaded without a job on it. That can be a layout change, so it counts as unread, not as closed.
    const notice = closureNotice(pageText(html));
    if (notice) throw new PostingGone(`Closure notice on the page: ${notice}`);
    throw new HttpError('temporary', 'The page loaded without any job data');
  }
  const places = asList(data.jobLocation).map((place: any) => {
    const address = place?.address ?? {};
    if (typeof address === 'string') return { label: address, country: null };
    const named = textOrNull(address.addressCountry?.name ?? address.addressCountry);
    const country = named && countryName(named);
    const label = tidy([address.addressLocality, address.addressRegion, country].map(textOrNull).filter(Boolean).join(', '));
    return { label: label || (textOrNull(place?.name) ?? ''), country };
  });
  const record = systemRecord(html);
  // There is a town called Remote in Oregon, so one site's map puts every remote job there.
  const notATown = asList<string>(context.source.options.placeMeansRemote);
  const labels = places.map((place) => (notATown.includes(place.label) ? 'Remote' : record?.remotePlaces.find(({ town }) => place.label.startsWith(town))?.label ?? place.label));
  const eligible = asList(data.applicantLocationRequirements).map((area: any) => textOrNull(area?.name)).filter((name): name is string => Boolean(name)).map(countryName);
  const remote = asList(data.jobLocationType).some((type) => /telecommute/i.test(String(type)));
  const visible = context.source.options.visible as VisibleRules | undefined;
  const onPage = context.source.options.onPage as PrintedFacts | undefined;
  const words = visible || onPage ? pageText(html) : '';
  const printed = (pattern: string | undefined): string | null => (pattern ? textOrNull(new RegExp(pattern, 'im').exec(words)?.[1]) : null);
  const ownPlaces = printed(onPage?.places);
  if (ownPlaces) labels.splice(0, labels.length, ...ownPlaces.split(/\s*;\s*/).map(tidy));
  if (labels.filter(Boolean).length === 0) labels.push(printed(onPage?.location) ?? placeInAddress(context, url));
  const identifier = typeof data.identifier === 'object' && data.identifier ? data.identifier.value ?? data.identifier['@value'] : data.identifier;
  // Some sites escape the description twice.
  const ends = parseEmployerDate(data.validThrough, context.timeZone).on;
  const description = String(data.description ?? '');
  const markup = (/<\w/.test(description) ? description : decodeEntities(description)).replace(/&amp;(#x?[0-9a-f]+;)/gi, '&$1');
  const extra = ['responsibilities', 'qualifications', 'educationRequirements', 'experienceRequirements', 'skills']
    .map((key) => [key, textOrNull(data[key])] as const)
    .filter(([, value]) => value && !markup.includes(value))
    .map(([key, value]) => `<h3>${key === 'responsibilities' ? 'Responsibilities' : 'Qualifications'}</h3><p>${value}</p>`)
    .join('') + [...(visible?.facts ?? []), ...(onPage?.facts ?? [])].map((pattern) => new RegExp(pattern, 'im').exec(words)?.[0]).filter((fact) => fact && !markup.includes(fact)).map((fact) => `<p>${fact!.replace(/</g, '&lt;')}</p>`).join('');
  return {
    requisitionId: printed(onPage?.requisition) ?? printed(visible?.requisition) ?? textOrNull(identifier) ?? knownId,
    title: tidy(decodeEntities(String(data.title ?? ''))),
    url,
    descriptionHtml: markup + extra,
    locations: [...new Set([...labels, ...eligible.map((name) => `Applicants in ${name}`)].filter(Boolean))],
    // Some sites print "Remote" where the country belongs.
    countries: [...new Set(places.map((place) => place.country ?? (context.source.options.namesEveryState && place.label && placeKind(place.label) !== 'us' ? ABROAD : null)).filter((name): name is string => Boolean(name) && !HOME.test(name!)))],
    workTypeLabel: record?.workType ?? workTypeOf(printed(onPage?.workType)) ?? (remote ? 'Remote (TELECOMMUTE)' : null),
    employmentLabel: printed(onPage?.employment) ?? (asList(data.employmentType).map(String).join(', ') || null),
    // A few sites stamp every job with the current time. Those dates are not posting dates.
    posted: context.source.options.datesAreNotReal ? UNDATED : earliest(parseEmployerDate(data.datePosted, context.timeZone), parseEmployerDate(record?.posted, context.timeZone), printedDate(context, html)),
    // An end date years away is a placeholder.
    closesOn: ends && ends <= addDays(context.today, 370) ? ends : null,
    open: record && !record.open ? false : null,
  };
}
