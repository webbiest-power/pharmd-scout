import { createHash } from 'node:crypto';

/** Query values some hiring systems use to name the job. Everything else in a query is tracking. */
const ID_PARAMS = ['gh_jid', 'jobid', 'job_id', 'job', 'jid', 'id', 'req', 'reqid', 'requisitionid', 'pid'];

/** One spelling for a posting's address, so the same page is never stored twice. */
export function canonicalUrl(url: string): string {
  const target = new URL(url);
  const keep = [...target.searchParams].filter(([key]) => ID_PARAMS.includes(key.toLowerCase())).sort(([a], [b]) => a.localeCompare(b));
  const path = target.pathname.replace(/^\/[a-z]{2}-[A-Z]{2}(?=\/)/, '').replace(/\/+$/, '') || '/';
  const query = keep.map(([key, value]) => `${key.toLowerCase()}=${encodeURIComponent(value)}`).join('&');
  return `https://${target.host.toLowerCase()}${path}${query ? `?${query}` : ''}`;
}

/** Employer plus requisition ID. Without an ID, employer plus the posting's own address. */
export function dedupeKey(employerId: string, requisitionId: string | null, url: string): string {
  const id = requisitionId?.trim().toUpperCase();
  return id ? `${employerId}|req|${id}` : `${employerId}|url|${canonicalUrl(url)}`;
}

export const hashOf = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
