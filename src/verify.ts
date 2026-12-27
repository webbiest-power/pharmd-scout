import { applyLink, readVisible, systemRecord } from './connectors/sitemap.ts';
import type { Connector, ConnectorContext, LinkCheck, PostingIdentity } from './connectors/types.ts';
import { findJobPosting, pageHeading, pageText } from './html.ts';
import { HttpError } from './http.ts';
import { canonicalUrl } from './identity.ts';
import { closureNotice } from './notices.ts';

const tokensOf = (posting: PostingIdentity): string[] => {
  const trailing = /([A-Za-z]{0,6}-?\d{4,}[\w-]*)\/?$/.exec(new URL(posting.url).pathname)?.[1];
  return [posting.requisitionId, trailing].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());
};

/** Judges the page behind the Apply button. A page that loads is not enough: it has to be this job, and open. */
export function judgePage(posting: PostingIdentity, page: { status: number; finalUrl: string; text: string }): LinkCheck {
  const base = { url: posting.url, finalUrl: page.finalUrl, httpStatus: page.status };
  if (page.status === 404 || page.status === 410) return { ...base, state: 'closed', note: `The page is gone (${page.status})` };
  if (page.status < 200 || page.status >= 300) return { ...base, state: 'retry', note: `The page answered ${page.status}` };

  const samePage = canonicalUrl(page.finalUrl) === canonicalUrl(posting.url);
  const tokens = tokensOf(posting);
  if (!samePage && !tokens.some((token) => page.finalUrl.toLowerCase().includes(token))) {
    return { ...base, state: 'mismatch', note: 'The link now leads to a general page instead of this job' };
  }
  // Phenom pages always carry a hidden "this job has been filled" panel, so its wording says nothing. They also carry
  // the hiring system's own record of the job, which is only there while the job is posted and says if it closed.
  const record = systemRecord(page.text);
  if (record && !record.open) return { ...base, state: 'closed', note: 'The hiring system’s record on the page says the job is closed' };
  const notice = record ? null : closureNotice(pageText(page.text));
  if (notice) return { ...base, state: 'closed', note: `Closure notice on the page: ${notice}` };

  const data = findJobPosting(page.text);
  if (data) {
    const identifier = data.identifier && typeof data.identifier === 'object' ? data.identifier.value : data.identifier;
    const title = String(data.title ?? '').trim().toLowerCase();
    if (identifier && posting.requisitionId && String(identifier).toLowerCase() !== posting.requisitionId.toLowerCase() && title !== posting.title.trim().toLowerCase()) {
      return { ...base, state: 'mismatch', note: `The page now shows requisition ${identifier}` };
    }
  }
  return { ...base, state: 'open', note: data ? 'The page shows this job and is open' : 'The page loads at this job’s address' };
}

/**
 * Checks one posting the way an applicant would meet it. The hiring system is asked first when it can answer
 * for the exact requisition, then the public page behind the Apply button is opened. Nothing is ever submitted.
 */
export async function checkLink(context: ConnectorContext, connector: Connector, posting: PostingIdentity): Promise<LinkCheck> {
  try {
    if (connector.isOpen) {
      const system = await connector.isOpen(context, posting);
      if (system.state !== 'open') return system;
      const page = judgePage(posting, await context.http.request(posting.url));
      return page.state === 'open' ? { ...page, note: system.note } : page;
    }
    const response = await context.http.request(posting.url);
    const verdict = judgePage(posting, response);
    if (verdict.state !== 'open') return verdict;
    // Without a hiring system to ask, the page itself has to show this job and a way to apply.
    const visibleTitle = findJobPosting(response.text) ? null : readVisible(context, response.text, posting.url)?.title ?? pageHeading(response.text);
    const showsJob = visibleTitle === null || visibleTitle.toLowerCase() === posting.title.trim().toLowerCase();
    if (!showsJob) return { ...verdict, state: 'retry', note: 'The page loaded without this job on it' };
    const { applyPattern } = context.source.options as { applyPattern?: string };
    const canApply = applyPattern
      ? applyLink(context.source.options, response.text, posting.requisitionId) !== null
      : Boolean(systemRecord(response.text)?.applyUrl) || /\bapply\b|\bsubmit\s+(?:your\s+)?(?:interest|application|resume)\b/i.test(pageText(response.text));
    if (!canApply) return { ...verdict, state: 'retry', note: 'The page shows the job but no way to apply' };
    return { ...verdict, page: response.text, note: applyPattern ? 'The page shows this job and links to the employer’s application form for the same requisition' : 'The page shows this job and a way to apply' };
  } catch (error) {
    const reason = error instanceof HttpError ? error : new HttpError('temporary', (error as Error).message);
    if (reason.kind === 'not_allowed_host') return { state: 'mismatch', url: posting.url, finalUrl: null, httpStatus: null, note: reason.message };
    return { state: 'retry', url: posting.url, finalUrl: null, httpStatus: reason.status, note: reason.message };
  }
}
