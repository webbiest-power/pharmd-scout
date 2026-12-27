import { addDays, parseEmployerDate, UNDATED } from '../dates.ts';
import { decodeEntities, findJobPosting, htmlToBlocks, pageHeading, pageText, tidy } from '../html.ts';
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
  requisition: string;
  posted: string;
  location?: string;
  /** The job text starts after the first line that matches this… */
  start: string;
  /** …skips any lines right after it that match this, such as share buttons… */
  skip?: string;
  /** …and stops before the next line that matches this. */
  end: string;
  /** Facts printed outside the job text that belong with it, such as "Travel: 25%". */
  facts?: string[];
}

/** Words in a page's address that make it worth reading first. Every other page is still read after these. */
const WORTH_READING_FIRST =
  /pharm-?d\b|pharmacist|pharmacy|\brph\b|formular|medication|\bdrug|\bmtm\b|\bpbm\b|prior-auth|utilization|managed-care|market-access|payer|rebate|medical-(?:affairs|information|writ|scien|communic|director|liaison|review)|health-outcomes|\bheor\b|evidence|pharmacovig|safety|regulatory|clinical-(?:program|consult|account|strateg|review|editor|content|informatic|operations|manager|director)|therapeutic|residen|fellow/i;
const ROUTINE = /technician|\bintern\b|cashier|driver|clerk|courier|warehouse|store|sales|\brn\b|nurse/i;
const FIRST_LOOK = 150;

/** The list is read once per scan, for the first look and for the full read. */
const listed = new WeakMap<ConnectorContext, ListOutcome>();

export const sitemap: Connector = {
  /** These sites have no search the app may use, so the words in each page's address are used instead. */
  async search(context): Promise<ListedJob[]> {
    const { jobs } = await sitemap.list(context);
    const recent = jobs.filter((job) => (job.posted.atLeastDaysOld ?? 0) < context.windowDays);
    return recent.filter((job) => WORTH_READING_FIRST.test(addressWords(job.url)) && !ROUTINE.test(addressWords(job.url))).slice(0, FIRST_LOOK);
  },

  async list(context): Promise<ListOutcome> {
    const known = listed.get(context);
    if (known) return known;
    const { sitemaps, jobUrlPattern, idPattern, dated } = context.source.options as { sitemaps: string[]; jobUrlPattern: string; idPattern?: string; dated?: boolean };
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
    // The freshest jobs are read first in case a scan has to stop early. Where pages carry no real date, newer ones have higher numbers.
    const newestFirst = [...jobs.values()].sort((a, b) => (dated ? b.locationText.localeCompare(a.locationText) : 0) || trailingNumber(b.url) - trailingNumber(a.url));
    const outcome: ListOutcome = {
      jobs: newestFirst,
      reportedTotal: jobs.size,
      complete: failures.length === 0 && queue.length === 0,
      note: failures.length > 0 ? `${failures.length} sitemap part(s) could not be read.` : '',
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
};

/** The readable part of a job page's address, such as "/clinical-pharmacist-remote/". */
const addressWords = (url: string): string => decodeURIComponent(new URL(url).pathname.replace(/%(?![0-9a-f]{2})/gi, '%25'));

export const trailingNumber = (url: string): number => Number(/(\d{3,})\D*$/.exec(url)?.[1] ?? 0);

/** The address of the employer's application form for one requisition, if the page links to it. */
export function applyLink(options: Record<string, any>, html: string, requisitionId: string | null): string | null {
  if (!options.applyPattern || !requisitionId) return null;
  const pattern = new RegExp(String(options.applyPattern).replace('{requisition}', requisitionId.replace(/[^A-Za-z0-9-]/g, '\\$&')), 'i');
  return pattern.exec(decodeEntities(html))?.[0] ?? null;
}

/** Reads the job from what the page shows, for sites that leave out the search-engine data. */
function readVisible(context: ConnectorContext, html: string, url: string): RawPosting | null {
  const rules = context.source.options.visible as VisibleRules | undefined;
  if (!rules) return null;
  const lines = htmlToBlocks(html);
  const find = (pattern: string | undefined): string | null => {
    if (!pattern) return null;
    for (const line of lines) {
      const match = new RegExp(pattern, 'i').exec(line.text);
      if (match) return tidy(match[1] ?? match[0]);
    }
    return null;
  };
  const requisitionId = find(rules.requisition);
  const title = pageHeading(html);
  let from = lines.findIndex((line) => new RegExp(rules.start, 'i').test(line.text));
  if (!requisitionId || !title || from < 0) return null;
  while (rules.skip && lines[from + 1] && new RegExp(rules.skip, 'i').test(lines[from + 1]!.text)) from += 1;
  const until = lines.findIndex((line, index) => index > from && new RegExp(rules.end, 'i').test(line.text));
  const facts = (rules.facts ?? []).map((pattern) => find(pattern)).filter((fact): fact is string => fact !== null);
  const body = lines.slice(from + 1, until < 0 ? undefined : until);
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const location = find(rules.location);
  return {
    requisitionId, title, url,
    descriptionHtml: [...facts.map((fact) => `<p>${escape(fact)}</p>`), ...body.map((line) => (line.kind === 'heading' ? `<h3>${escape(line.text)}</h3>` : line.kind === 'bullet' ? `<li>${escape(line.text)}</li>` : `<p>${escape(line.text)}</p>`))].join(''),
    locations: location ? [location] : [],
    countries: [],
    workTypeLabel: null,
    employmentLabel: null,
    posted: parseEmployerDate(find(rules.posted), context.timeZone),
    closesOn: null,
    open: null,
  };
}

/** Reads a career page into the common shape: its JobPosting data first, else what the page shows. */
export function readJobPage(context: ConnectorContext, html: string, url: string, knownId: string | null): RawPosting {
  const data = findJobPosting(html);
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
    const country = textOrNull(address.addressCountry?.name ?? address.addressCountry);
    const label = [address.addressLocality, address.addressRegion, country].map(textOrNull).filter(Boolean).join(', ');
    return { label: label || (textOrNull(place?.name) ?? ''), country };
  });
  const eligible = asList(data.applicantLocationRequirements).map((area: any) => textOrNull(area?.name)).filter((name): name is string => Boolean(name));
  const remote = asList(data.jobLocationType).some((type) => /telecommute/i.test(String(type)));
  const visible = context.source.options.visible as VisibleRules | undefined;
  const words = visible ? pageText(html) : '';
  const fromPage = visible ? new RegExp(visible.requisition, 'im').exec(words)?.[1] ?? null : null;
  const identifier = typeof data.identifier === 'object' && data.identifier ? data.identifier.value ?? data.identifier['@value'] : data.identifier;
  // Some sites escape the description twice.
  const ends = parseEmployerDate(data.validThrough, context.timeZone).on;
  const description = String(data.description ?? '');
  const markup = /<\w/.test(description) ? description : decodeEntities(description);
  const extra = ['responsibilities', 'qualifications', 'educationRequirements', 'experienceRequirements', 'skills']
    .map((key) => [key, textOrNull(data[key])] as const)
    .filter(([, value]) => value && !markup.includes(value))
    .map(([key, value]) => `<h3>${key === 'responsibilities' ? 'Responsibilities' : 'Qualifications'}</h3><p>${value}</p>`)
    .join('') + (visible?.facts ?? []).map((pattern) => new RegExp(pattern, 'im').exec(words)?.[0]).filter((fact) => fact && !markup.includes(fact)).map((fact) => `<p>${fact!.replace(/</g, '&lt;')}</p>`).join('');
  return {
    requisitionId: fromPage ?? textOrNull(identifier) ?? knownId,
    title: tidy(decodeEntities(String(data.title ?? ''))),
    url,
    descriptionHtml: markup + extra,
    locations: [...new Set([...places.map((place) => place.label), ...eligible.map((name) => `Applicants in ${name}`)].filter(Boolean))],
    countries: [...new Set(places.map((place) => place.country).filter((name): name is string => Boolean(name)))],
    workTypeLabel: remote ? 'Remote (TELECOMMUTE)' : null,
    employmentLabel: asList(data.employmentType).map(String).join(', ') || null,
    // A few sites stamp every job with the current time. Those dates are not posting dates.
    posted: context.source.options.datesAreNotReal ? UNDATED : parseEmployerDate(data.datePosted, context.timeZone),
    // An end date years away is a placeholder.
    closesOn: ends && ends <= addDays(context.today, 370) ? ends : null,
    open: null,
  };
}
