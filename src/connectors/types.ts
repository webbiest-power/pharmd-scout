import type { Posted } from '../dates.ts';
import type { HttpClient } from '../http.ts';

export interface SourceConfig {
  id: string;
  employerId: string;
  connector: string;
  /** The employer page people land on. */
  careersUrl: string;
  method: string;
  /** Hosts the employer uses for listings and applications. Nothing else is ever contacted. */
  hosts: string[];
  options: Record<string, any>;
  minDelayMs?: number;
  brand?: string;
}

/** A row in the employer's job list, before the description has been read. */
export interface ListedJob {
  key: string;
  url: string;
  title: string;
  locationText: string;
  requisitionId: string | null;
  posted: Posted;
  /** Set when the list already carries the whole posting. */
  raw?: unknown;
}

export interface ListOutcome {
  jobs: ListedJob[];
  /** The total the employer's own site claims. */
  reportedTotal: number | null;
  /** False when a limit or failure means some listings were not seen. */
  complete: boolean;
  note: string;
}

/** One employer posting in a common shape. Facts the employer does not state stay null. */
export interface RawPosting {
  requisitionId: string | null;
  title: string;
  url: string;
  descriptionHtml: string;
  locations: string[];
  countries: string[];
  /** The hiring system's own field, such as "Remote" or "Hybrid". */
  workTypeLabel: string | null;
  employmentLabel: string | null;
  posted: Posted;
  closesOn: string | null;
  /** False when the hiring system says applications are closed. */
  open: boolean | null;
}

export type LinkState = 'open' | 'closed' | 'mismatch' | 'retry';

export interface LinkCheck {
  state: LinkState;
  url: string;
  finalUrl: string | null;
  httpStatus: number | null;
  note: string;
  /** The page that was opened, when it holds the whole posting. */
  page?: string;
}

export interface ConnectorContext {
  source: SourceConfig;
  http: HttpClient;
  /** Calendar day of the scan in the app's time zone. */
  today: string;
  timeZone: string;
  windowDays: number;
  /** Lets the scan open a posting's own address when the employer's feed names it, for example on the employer's own site. */
  allowLink?: (url: string) => void;
}

export interface PostingIdentity {
  requisitionId: string | null;
  title: string;
  url: string;
  listingKey: string;
}

export interface Connector {
  list(context: ConnectorContext): Promise<ListOutcome>;
  /** Uses the employer's own search to find postings worth reading first. It never replaces the full list. */
  search?(context: ConnectorContext, words: string[]): Promise<ListedJob[]>;
  /** One request returns every posting with its description, so these sources are read right away. */
  readsAtOnce?: boolean;
  /** The feed says where each posting lives, which can be the employer's own site. */
  namesLinks?: boolean;
  detail(context: ConnectorContext, job: ListedJob): Promise<RawPosting>;
  /** Reads the posting from a job page that is already open, so a link test also shows whether the words changed. */
  fromPage?(context: ConnectorContext, html: string, job: ListedJob): RawPosting;
  /** Asks the hiring system whether this exact requisition still accepts applications. */
  isOpen?(context: ConnectorContext, posting: PostingIdentity): Promise<LinkCheck>;
}

export class PostingGone extends Error {
  constructor(message = 'The posting is no longer published') {
    super(message);
    this.name = 'PostingGone';
  }
}

export const asList = <T>(value: T | T[] | null | undefined): T[] => (value == null ? [] : Array.isArray(value) ? value : [value]);

export const textOrNull = (value: unknown): string | null => {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
};
