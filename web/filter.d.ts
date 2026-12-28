import type { JobCard } from '../src/feed.ts';
export interface Filters {
  q: string; view: string; days: number; state: string; license: string; licensedIn: string[]; degrees: string[]; types: string[];
  payMin: number; payUnlisted: boolean; hideTitle: boolean; seen: boolean; sort: string;
}
export const DEFAULTS: Readonly<Filters>;
export const HOURS_PER_YEAR: number;
export function ageInDays(postedOn: string, today: string): number;
export function yearlyTop(pay: JobCard['pay']): number;
export function openToState(job: JobCard, state: string): 'yes' | 'no' | 'unknown';
export function licenseFits(job: JobCard, held: string[]): boolean;
export function matches(job: JobCard, filters: Partial<Filters>, today: string): boolean;
export function byNewest(a: JobCard, b: JobCard): number;
export function applyFilters(jobs: JobCard[], filters: Partial<Filters>, today: string): JobCard[];
export function whyEmpty(days: number, meta: { readByDay?: Record<string, number>; unclearByDay?: Record<string, number>; newestOn?: string | null }, today: string): { lines: string[]; byDay: string; instead: number | null };
export function summarize(jobs: JobCard[]): { total: number; missedByTitleSearch: number; missedByDegree: Record<string, number> };
export function fromParams(params: URLSearchParams): Filters;
export function toParams(filters: Partial<Filters>): URLSearchParams;
