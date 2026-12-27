import { parseEmployerDate } from '../dates.ts';
import { decodeEntities } from '../html.ts';
import { expectOk, parseJsonBody } from '../http.ts';
import type { Connector, ConnectorContext, LinkCheck, ListedJob, ListOutcome, PostingIdentity, RawPosting } from './types.ts';
import { PostingGone, textOrNull } from './types.ts';

/** Hiring systems with documented public job APIs. */

const getJson = async <T>(context: ConnectorContext, url: string, what: string): Promise<T> => {
  const response = await context.http.request(url, { accept: 'application/json', maxBytes: 40_000_000 });
  if (response.status === 404 || response.status === 410) throw new PostingGone(`${what} was not found`);
  return parseJsonBody<T>(expectOk(response, what), what);
};

const present = (values: (string | null | undefined)[]): string[] => [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];

const allInOne = (context: ConnectorContext, jobs: ListedJob[]): ListOutcome => {
  for (const job of jobs) context.allowLink?.(job.url);
  return { jobs, reportedTotal: jobs.length, complete: true, note: '' };
};

/** Asks a feed about one posting. A posting that has been taken down answers "not found". */
async function askAbout(context: ConnectorContext, posting: PostingIdentity, address: string, idOf: (job: any) => unknown, isOpen = (_job: any): boolean => true): Promise<LinkCheck> {
  const response = await context.http.request(address, { accept: 'application/json' });
  const base = { url: posting.url, finalUrl: response.finalUrl, httpStatus: response.status };
  if (response.status === 404 || response.status === 410) return { ...base, state: 'closed', note: 'The hiring system no longer lists this job' };
  const job = parseJsonBody<any>(expectOk(response, 'The posting'), 'The posting');
  if (String(idOf(job)) !== posting.listingKey) return { ...base, state: 'mismatch', note: 'The hiring system answered with a different job' };
  return isOpen(job) ? { ...base, state: 'open', note: 'The hiring system lists this job as open' } : { ...base, state: 'closed', note: 'The employer has stopped taking applications' };
}

/** https://developers.greenhouse.io/job-board.html */
export const greenhouse: Connector = {
  readsAtOnce: true,
  namesLinks: true,
  async list(context) {
    const body = await getJson<{ jobs: any[]; meta?: { total?: number } }>(
      context,
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(context.source.options.board)}/jobs?content=true`,
      'The job board',
    );
    const outcome = allInOne(
      context,
      body.jobs.map((job) => ({
        key: String(job.id),
        url: job.absolute_url,
        title: job.title ?? '',
        locationText: job.location?.name ?? '',
        requisitionId: textOrNull(job.requisition_id) ?? String(job.id),
        // updated_at changes on every edit, so it is never used as a posting date.
        posted: parseEmployerDate(job.first_published, context.timeZone),
        raw: job,
      })),
    );
    return { ...outcome, reportedTotal: body.meta?.total ?? outcome.jobs.length, complete: (body.meta?.total ?? 0) <= outcome.jobs.length };
  },
  isOpen: (context, posting) => askAbout(context, posting, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(context.source.options.board)}/jobs/${posting.listingKey}`, (job) => job.id),
  async detail(_context, listed) {
    const job = listed.raw as any;
    return {
      requisitionId: listed.requisitionId,
      title: listed.title,
      url: listed.url,
      descriptionHtml: decodeEntities(String(job.content ?? '')),
      locations: present([job.location?.name, ...(job.offices ?? []).map((office: any) => office.location ?? office.name)]),
      countries: [],
      workTypeLabel: labelFromMetadata(job.metadata, /remote|work(place)? type|location type/i),
      employmentLabel: labelFromMetadata(job.metadata, /employment type|time type|job type/i),
      posted: listed.posted,
      closesOn: null,
      open: true,
    } satisfies RawPosting;
  },
};

const labelFromMetadata = (metadata: unknown, name: RegExp): string | null => {
  if (!Array.isArray(metadata)) return null;
  const field = metadata.find((item: any) => name.test(String(item?.name ?? '')));
  return Array.isArray(field?.value) ? field.value.join(', ') : textOrNull(field?.value);
};

/** https://github.com/lever/postings-api */
export const lever: Connector = {
  readsAtOnce: true,
  namesLinks: true,
  async list(context) {
    const jobs: ListedJob[] = [];
    for (let skip = 0; skip < 20_000; skip += 100) {
      const rows = await getJson<any[]>(context, `https://${context.source.options.apiHost ?? 'api.lever.co'}/v0/postings/${context.source.options.site}?mode=json&limit=100&skip=${skip}`, 'The job list');
      jobs.push(
        ...rows.map((job) => ({
          key: String(job.id),
          url: job.hostedUrl,
          title: job.text ?? '',
          locationText: job.categories?.location ?? '',
          requisitionId: String(job.id),
          posted: parseEmployerDate(job.createdAt, context.timeZone),
          raw: job,
        })),
      );
      if (rows.length < 100) break;
    }
    return allInOne(context, jobs);
  },
  isOpen: (context, posting) => askAbout(context, posting, `https://${context.source.options.apiHost ?? 'api.lever.co'}/v0/postings/${context.source.options.site}/${posting.listingKey}`, (job) => job.id),
  async detail(_context, listed) {
    const job = listed.raw as any;
    const lists = (job.lists ?? []).map((part: any) => `<h3>${part.text ?? ''}</h3><ul>${part.content ?? ''}</ul>`).join('');
    const pay = job.salaryRange ? `<p>Pay range: $${job.salaryRange.min} - $${job.salaryRange.max} ${job.salaryRange.interval ?? ''}</p>` : '';
    return {
      requisitionId: listed.requisitionId,
      title: listed.title,
      url: listed.url,
      descriptionHtml: `${job.description ?? ''}${lists}${job.additional ?? ''}${pay}`,
      locations: present([job.categories?.location, ...(job.categories?.allLocations ?? [])]),
      countries: present([job.country]),
      workTypeLabel: job.workplaceType && job.workplaceType !== 'unspecified' ? job.workplaceType : null,
      employmentLabel: textOrNull(job.categories?.commitment),
      posted: listed.posted,
      closesOn: null,
      open: true,
    };
  },
};

/** https://developers.ashbyhq.com/docs/public-job-posting-api */
export const ashby: Connector = {
  readsAtOnce: true,
  namesLinks: true,
  async list(context) {
    const body = await getJson<{ jobs: any[] }>(context, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(context.source.options.board)}?includeCompensation=true`, 'The job board');
    return allInOne(
      context,
      body.jobs
        .filter((job) => job.isListed !== false)
        .map((job) => ({
          key: String(job.id),
          url: job.jobUrl,
          title: job.title ?? '',
          locationText: job.location ?? '',
          requisitionId: String(job.id),
          posted: parseEmployerDate(job.publishedAt, context.timeZone),
          raw: job,
        })),
    );
  },
  async detail(_context, listed) {
    const job = listed.raw as any;
    const pay = textOrNull(job.compensation?.compensationTierSummary);
    return {
      requisitionId: listed.requisitionId,
      title: listed.title,
      url: listed.url,
      descriptionHtml: `${job.descriptionHtml ?? ''}${pay ? `<p>Pay: ${pay}</p>` : ''}`,
      locations: present([job.location, ...(job.secondaryLocations ?? []).map((place: any) => place.location)]),
      countries: present([job.address?.postalAddress?.addressCountry]),
      workTypeLabel: textOrNull(job.workplaceType) ?? (job.isRemote === true ? 'Remote' : null),
      employmentLabel: textOrNull(job.employmentType)?.replace(/([a-z])([A-Z])/g, '$1 $2') ?? null,
      posted: listed.posted,
      closesOn: null,
      open: true,
    };
  },
};

/** https://developers.smartrecruiters.com/docs/posting-api */
export const smartrecruiters: Connector = {
  async list(context) {
    const base = `https://api.smartrecruiters.com/v1/companies/${context.source.options.company}/postings`;
    const jobs: ListedJob[] = [];
    let total = 0;
    for (let offset = 0; offset < 20_000; offset += 100) {
      const body = await getJson<{ totalFound: number; content: any[] }>(context, `${base}?limit=100&offset=${offset}`, 'The job list');
      total = body.totalFound;
      jobs.push(
        ...body.content.map((job) => ({
          key: String(job.id),
          url: `https://jobs.smartrecruiters.com/${context.source.options.company}/${job.id}`,
          title: job.name ?? '',
          locationText: [job.location?.city, job.location?.region, job.location?.country, job.location?.remote ? 'Remote' : ''].filter(Boolean).join(', '),
          requisitionId: textOrNull(job.refNumber) ?? String(job.id),
          posted: parseEmployerDate(job.releasedDate, context.timeZone),
        })),
      );
      if (body.content.length === 0 || jobs.length >= total) break;
    }
    return { jobs, reportedTotal: total, complete: jobs.length >= total, note: '' };
  },
  isOpen: (context, posting) => askAbout(context, posting, `https://api.smartrecruiters.com/v1/companies/${context.source.options.company}/postings/${posting.listingKey}`, (job) => job.id, (job) => job.active !== false),
  async detail(context, listed) {
    const job = await getJson<any>(context, `https://api.smartrecruiters.com/v1/companies/${context.source.options.company}/postings/${listed.key}`, 'The posting');
    const sections = Object.values((job.jobAd?.sections ?? {}) as Record<string, { title?: string; text?: string }>);
    return {
      requisitionId: textOrNull(job.refNumber) ?? listed.requisitionId,
      title: job.name ?? listed.title,
      url: textOrNull(job.postingUrl) ?? listed.url,
      descriptionHtml: sections.map((part) => `<h3>${part.title ?? ''}</h3>${part.text ?? ''}`).join(''),
      locations: present([[job.location?.city, job.location?.region].filter(Boolean).join(', ')]),
      countries: present([job.location?.country]),
      workTypeLabel: job.location?.remote === true ? 'Remote' : job.location?.hybrid === true ? 'Hybrid' : null,
      employmentLabel: textOrNull(job.typeOfEmployment?.label),
      posted: parseEmployerDate(job.releasedDate, context.timeZone),
      closesOn: null,
      open: job.active === false ? false : true,
    };
  },
};

/** Oracle Recruiting Cloud career sites use this public endpoint for their own pages. */
export const oracle: Connector = {
  async list(context) {
    const { host, siteNumber } = context.source.options as { host: string; siteNumber: string };
    const jobs: ListedJob[] = [];
    let total = 0;
    for (let offset = 0; offset < 20_000; offset += 25) {
      const finder = `findReqs;siteNumber=${siteNumber},limit=25,offset=${offset},sortBy=POSTING_DATES_DESC`;
      const body = await getJson<{ items: any[] }>(
        context,
        `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`,
        'The job list',
      );
      const result = body.items?.[0] ?? {};
      const rows: any[] = result.requisitionList ?? [];
      total = Number(result.TotalJobsCount ?? 0);
      jobs.push(
        ...rows.map((job) => ({
          key: String(job.Id),
          url: `https://${host}/hcmUI/CandidateExperience/en/sites/${siteNumber}/job/${job.Id}`,
          title: job.Title ?? '',
          locationText: job.PrimaryLocation ?? '',
          requisitionId: String(job.Id),
          posted: parseEmployerDate(job.PostedDate, context.timeZone),
        })),
      );
      if (rows.length === 0 || jobs.length >= total) break;
    }
    return { jobs, reportedTotal: total, complete: jobs.length >= total, note: '' };
  },
  async detail(context, listed) {
    const { host, siteNumber } = context.source.options as { host: string; siteNumber: string };
    const body = await getJson<{ items: any[] }>(
      context,
      `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${encodeURIComponent(listed.key)}%22,siteNumber=${siteNumber}`,
      'The posting',
    );
    const job = body.items?.[0];
    if (!job) throw new PostingGone();
    const part = (title: string, html: unknown) => (textOrNull(html) ? `<h3>${title}</h3>${html}` : '');
    return {
      requisitionId: String(job.Id ?? listed.key),
      title: job.Title ?? listed.title,
      url: listed.url,
      descriptionHtml: part('Job description', job.ExternalDescriptionStr) + part('Responsibilities', job.ExternalResponsibilitiesStr) + part('Qualifications', job.ExternalQualificationsStr),
      locations: present([job.PrimaryLocation, ...(job.secondaryLocations ?? []).map((place: any) => place.Name)]),
      countries: present([job.PrimaryLocationCountry]),
      workTypeLabel: textOrNull(job.WorkplaceType),
      employmentLabel: textOrNull(job.JobSchedule),
      posted: parseEmployerDate(job.ExternalPostedStartDate, context.timeZone),
      closesOn: parseEmployerDate(job.ExternalPostedEndDate, context.timeZone).on,
      open: true,
    };
  },
};
