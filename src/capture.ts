import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { SourceConfig } from './connectors/types.ts';
import { run, type DB } from './db.ts';
import { HttpError, type HttpClient, type HttpResponse, type RequestOptions } from './http.ts';

/**
 * Replays employer pages that were copied from a browser through the normal scan. It exists for places where
 * the scanner itself cannot reach employer sites. The same connectors, rules, dates, duplicate checks and link
 * checks run; only the network is replaced. A capture is always reported as a partial scan.
 *
 * One folder per source:
 *   source.json   when and how it was copied, and the total the employer's site showed
 *   list.tsv      optional rows that were listed but not copied: path, title, location label
 *   <req>.txt     one posting: "key: value" lines, a line with ---, then the text ("# " heading, "- " bullet)
 */
export interface CapturedPosting {
  head: Record<string, string>;
  body: string;
}

export interface Capture {
  source: string;
  capturedAt: string;
  by: string;
  scope: string;
  reportedTotal: number | null;
  postings: CapturedPosting[];
  listed: { path: string; title: string; label: string }[];
}

export function readCapture(folder: string): Capture {
  const about = JSON.parse(readFileSync(join(folder, 'source.json'), 'utf8')) as Omit<Capture, 'source' | 'postings' | 'listed'>;
  const listFile = join(folder, 'list.tsv');
  const listed = existsSync(listFile)
    ? readFileSync(listFile, 'utf8').split('\n').filter(Boolean).map((line) => {
        const [path = '', title = '', label = ''] = line.split('\t');
        return { path, title, label };
      })
    : [];
  const postings = readdirSync(folder)
    .filter((name) => name.endsWith('.txt'))
    .sort()
    .map((name) => {
      const text = readFileSync(join(folder, name), 'utf8');
      const cut = text.indexOf('\n---\n');
      const head = Object.fromEntries(text.slice(0, cut).split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
      return { head, body: text.slice(cut + 5) };
    });
  return { ...about, source: basename(folder.replace(/\/+$/, '')), postings, listed };
}

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const toHtml = (body: string): string =>
  body
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => (line.startsWith('# ') ? `<p><b>${escape(line.slice(2))}</b></p>` : line.startsWith('- ') ? `<ul><li>${escape(line.slice(2))}</li></ul>` : `<p>${escape(line)}</p>`))
    .join('');

export function captureClient(capture: Capture, source: SourceConfig): HttpClient {
  const answer = source.connector === 'workday' ? workdayAnswers(capture, source) : pageAnswers(capture, source);
  let requestCount = 0;
  return {
    get requestCount() {
      return requestCount;
    },
    async request(url: string, options: RequestOptions = {}): Promise<HttpResponse> {
      requestCount += 1;
      const text = answer(url, options);
      if (text === null) throw new HttpError('temporary', 'Listed, but not opened in this capture');
      return { requestedUrl: url, finalUrl: url, status: 200, contentType: '', text };
    },
  };
}

type Answers = (url: string, options: RequestOptions) => string | null;

function workdayAnswers(capture: Capture, source: SourceConfig): Answers {
  const { host, tenant, site } = source.options as { host: string; tenant: string; site: string };
  const api = `https://${host}/wday/cxs/${tenant}/${site}`;
  const publicSite = `https://${host}/${site}`;
  const byPath = new Map(capture.postings.map((posting) => [posting.head.path!, posting]));
  const rows = [
    ...capture.postings.map(({ head }) => ({ title: head.title, externalPath: head.path, locationsText: places(head).length > 1 ? `${places(head).length} Locations` : head.location, postedOn: head.postedOn })),
    ...capture.listed.filter((row) => !byPath.has(row.path)).map((row) => ({ title: row.title, externalPath: row.path, locationsText: row.label, postedOn: 'Posted 4 Days Ago' })),
  ];
  return (url, options) => {
    if (url === `${api}/jobs`) {
      const offset = Number((options.json as { offset?: number }).offset ?? 0);
      return JSON.stringify({ total: capture.reportedTotal ?? undefined, jobPostings: rows.slice(offset, offset + 20) });
    }
    if (url.startsWith(api)) {
      const posting = byPath.get(url.slice(api.length));
      if (!posting) return null;
      const { head, body } = posting;
      const [location, ...additionalLocations] = places(head);
      return JSON.stringify({
        jobPostingInfo: {
          title: head.title, jobDescription: toHtml(body), location, additionalLocations, postedOn: head.postedOn, startDate: head.startDate, endDate: head.endDate,
          timeType: head.timeType, remoteType: head.remoteType, jobReqId: head.requisition, country: { descriptor: 'United States of America' },
          canApply: true, posted: true, externalUrl: publicSite + head.path,
        },
      });
    }
    const posting = byPath.get(url.slice(publicSite.length));
    return posting?.head.pageHasApply === 'yes' ? `<title>${escape(posting.head.title!)}</title><h2>${escape(posting.head.title!)}</h2><button>Apply</button>` : null;
  };
}

const places = (head: Record<string, string>): string[] => (head.location ?? '').split(' | ');

/** Career pages read from a sitemap. The page is rebuilt from what was visible, in the order it was shown. */
function pageAnswers(capture: Capture, source: SourceConfig): Answers {
  const byUrl = new Map(capture.postings.map((posting) => [posting.head.url!, posting]));
  const sitemaps = source.options.sitemaps as string[];
  return (url) => {
    if (url === sitemaps[0]) return `<urlset>${[...byUrl.keys()].map((link) => `<url><loc>${escape(link)}</loc></url>`).join('')}</urlset>`;
    const posting = byUrl.get(url);
    if (!posting) return null;
    const { head, body } = posting;
    const buttons = `<div><a href="${head.apply}">Apply</a></div><div><a href="${head.apply!.replace(/careersection\/\d+/, 'careersection/10020')}">Internal apply</a></div><div><button>Save Job</button></div>`;
    const facts = [`Requisition number: ${head.requisition}`, `Job category: ${head.category}`, `Primary location: ${head.location}`, `Date posted: ${head.posted}`, `Travel: ${head.travel}`];
    return `<html><head><title>${escape(head.title!)} at UnitedHealth Group</title></head><body><div>Search Jobs</div><h1>${escape(head.title!)}</h1><p>${escape(head.location!)}</p>${buttons}
      <h2>Caring. Connecting. Growing together.</h2><p>With these values to guide us, our people are committed to making a meaningful difference in the lives of those we are honored to serve.</p>
      <h2>${escape(head.title!)}</h2>${facts.map((fact) => `<div>${escape(fact)}</div>`).join('')}
      <h3>Share this job</h3><ul>${['Facebook (opens in new window)', 'X (opens in new window)', 'LinkedIn (opens in new window)', 'Email'].map((name) => `<li><a>${name}</a></li>`).join('')}</ul>
      ${toHtml(body)}${buttons}
      <h2>Benefits</h2><p>Learn more about our range of benefits designed to help you live well.</p><p>Regional Chief of Primary Care</p><p>Senior Pharmacy Technician</p></body></html>`;
  };
}

/** Records what a capture really covered, and when each public page was really opened. */
export function recordCapture(db: DB, capture: Capture): void {
  const latest = '(SELECT MAX(id) FROM source_scans WHERE source_id = ?)';
  run(db, `UPDATE source_scans SET status = 'partial', reported_total = ?, coverage_note = ? WHERE id = ${latest}`, capture.reportedTotal, `${capture.scope} Copied by ${capture.by}.`, capture.source);
  run(db, "UPDATE sources SET last_status = 'partial' WHERE id = ?", capture.source);
  for (const { head } of capture.postings) {
    if (!head.pageCheckedAt) continue;
    const posting = "(SELECT id FROM postings WHERE source_id = ? AND requisition_id = ? AND link_state = 'open')";
    run(db, `UPDATE link_checks SET checked_at = ? WHERE posting_id = ${posting} AND state = 'open'`, head.pageCheckedAt, capture.source, head.requisition!);
    run(db, `UPDATE postings SET last_verified_at = ? WHERE id = ${posting}`, head.pageCheckedAt, capture.source, head.requisition!);
  }
}
