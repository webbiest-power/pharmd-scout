import { summarize } from '../web/filter.js';
import { one, parseJson, type DB } from './db.ts';
import { publishedJobs, type JobCard } from './feed.ts';
import { dedupeKey } from './identity.ts';

/** A hand-built answer key. It is written from employer pages and never reads the app's own results. */
export interface AnswerKey {
  date: string;
  timeZone: string;
  method: string;
  jobs: {
    employer: string;
    requisitionId: string;
    title: string;
    url: string;
    postedOn: string;
    eligible: boolean;
    reason: string;
    evidence: string[];
  }[];
}

export interface RecallReport {
  reviewed: number;
  eligible: number;
  found: number;
  eligibleHiddenTitle: number;
  foundHiddenTitle: number;
  measured: boolean;
  missed: { title: string; url: string; requisitionId: string; employer: string; cause: string }[];
  /** Published by the app for the same employers and dates, but marked not eligible in the key. */
  extra: { title: string; url: string; requisitionId: string | null }[];
}

export function compareWithKey(db: DB, key: AnswerKey, now = new Date()): RecallReport {
  const feed = publishedJobs(db, now);
  const inFeed = new Set(feed.map((job) => dedupeKey(job.employerId, job.requisitionId, job.url)));
  const eligible = key.jobs.filter((job) => job.eligible);
  const hidden = eligible.filter((job) => !/\bpharmacist/i.test(job.title));
  const isFound = (job: AnswerKey['jobs'][number]) => inFeed.has(dedupeKey(job.employer, job.requisitionId, job.url));
  const notEligible = new Map(key.jobs.filter((job) => !job.eligible).map((job) => [dedupeKey(job.employer, job.requisitionId, job.url), job]));
  return {
    reviewed: key.jobs.length,
    eligible: eligible.length,
    found: eligible.filter(isFound).length,
    eligibleHiddenTitle: hidden.length,
    foundHiddenTitle: hidden.filter(isFound).length,
    measured: eligible.length > 0,
    missed: eligible.filter((job) => !isFound(job)).map((job) => ({ title: job.title, url: job.url, requisitionId: job.requisitionId, employer: job.employer, cause: causeOfMiss(db, job) })),
    extra: feed.filter((job) => notEligible.has(dedupeKey(job.employerId, job.requisitionId, job.url))).map((job) => ({ title: job.title, url: job.url, requisitionId: job.requisitionId })),
  };
}

function causeOfMiss(db: DB, job: AnswerKey['jobs'][number]): string {
  const row = one(db, 'SELECT p.*, c.decision, c.result FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id WHERE p.dedupe_key = ?', dedupeKey(job.employer, job.requisitionId, job.url));
  if (!row) {
    const listed = one(db, 'SELECT disposition FROM listings WHERE url LIKE ?', `%${job.requisitionId}%`);
    return listed ? `Listed but not read (${listed.disposition})` : 'Not in the app’s copy of the employer’s list';
  }
  const reasons = parseJson<{ reasons?: string[] }>(row.result, {}).reasons ?? [];
  if (row.decision !== 'publish') return `${row.decision === 'review' ? 'Waiting in review' : 'Left out'}: ${reasons.join('; ')}`;
  if (row.closed_at) return 'Marked closed';
  return `Link not confirmed open (${row.link_state})`;
}

/** Same seed, same sample, so anyone can repeat the draw. */
export function sampleJobs(jobs: JobCard[], size: number, seed: number): JobCard[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pool = [...jobs].sort((a, b) => a.id - b.id);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, size);
}

export const titleSearchReport = (jobs: JobCard[]) => summarize(jobs);

/** Compares where a person may live and the pay on each card with an answer list written from the postings. */
export function compareFacts(db: DB, file: { facts: { employer: string; requisitionId: string; scope: string; states: string[]; pay: { min: number; max: number; unit: string } | null }[] }, now = new Date()) {
  const cards = new Map(publishedJobs(db, now).map((job) => [`${job.employerId}|${job.requisitionId}`, job]));
  const rows = file.facts.map((fact) => {
    const job = cards.get(`${fact.employer}|${fact.requisitionId}`);
    const got = job ? { scope: job.remote.scope, states: job.remote.states, pay: job.pay && { min: job.pay.min, max: job.pay.max, unit: job.pay.unit } } : null;
    return { ...fact, got, whereRight: got?.scope === fact.scope && got.states.join() === fact.states.join(), payRight: got !== null && JSON.stringify(got.pay) === JSON.stringify(fact.pay) };
  });
  return { cards: rows.length, notInFeed: [...cards.keys()].filter((key) => !file.facts.some((fact) => `${fact.employer}|${fact.requisitionId}` === key)), right: rows.filter((row) => row.whereRight && row.payRight).length, wrong: rows.filter((row) => !row.whereRight || !row.payRight) };
}

/** Compares the app's decisions with outcomes written down before it judged the postings. */
export function compareWithHandRead(db: DB, file: { postings: { employer: string; requisitionId: string; expect: string; degree?: string }[] }, now = new Date()) {
  const feed = new Set(publishedJobs(db, now).map((job) => `${job.employerId}|${job.requisitionId}`));
  const rows = file.postings.map((item) => {
    const row = one(db, 'SELECT c.decision, c.degree_status FROM postings p JOIN classifications c ON c.posting_id = p.id WHERE p.dedupe_key = ?', dedupeKey(item.employer, item.requisitionId, 'https://x.invalid/'));
    const got = row ? (row.decision === 'publish' && !feed.has(`${item.employer}|${item.requisitionId}`) ? 'hidden' : (row.decision as string)) : 'not read';
    return { ...item, got, gotDegree: (row?.degree_status as string | undefined) ?? null, pass: got === item.expect && (!item.degree || item.degree === row?.degree_status) };
  });
  const matches = rows.filter((row) => row.expect === 'publish');
  return {
    matchesExpected: matches.length, matchesShown: matches.filter((row) => row.got === 'publish').length, matchesFullyRight: matches.filter((row) => row.pass).length,
    othersExpected: rows.length - matches.length, othersRight: rows.filter((row) => row.expect !== 'publish' && row.pass).length, wronglyShown: rows.filter((row) => row.expect !== 'publish' && row.got === 'publish').length, rows,
  };
}
