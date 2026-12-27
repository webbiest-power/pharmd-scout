import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config, ROOT } from './config.ts';
import type { SourceConfig } from './connectors/types.ts';
import { connectors } from './connectors/index.ts';
import { all, one, run, type DB } from './db.ts';

export interface RegistrySource {
  id: string;
  connector: string;
  careersUrl: string;
  method: string;
  hosts: string[];
  options: Record<string, any>;
  minDelayMs?: number;
  enabled?: boolean;
  notes?: string;
  /** The name on the postings when this career site belongs to one part of the employer, such as CenterWell at Humana. */
  brand?: string;
}
export interface RegistryEmployer {
  id: string;
  name: string;
  industry?: string;
  brands?: string[];
  enabled?: boolean;
  sources: RegistrySource[];
}
export interface Registry {
  about?: string;
  employers: RegistryEmployer[];
}

/** Job boards and aggregators are never a source, whatever the registry says. */
const JOB_BOARDS = /(?:^|\.)(?:indeed|linkedin|glassdoor|ziprecruiter|monster|careerbuilder|simplyhired|dice|jooble|talent|adzuna|jobright|theladders|flexjobs|google)\.[a-z.]+$/i;

/** A link found in an employer's own feed may be opened if it is an ordinary public site and not a job board. */
export const isEmployerHost = (host: string): boolean =>
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(host) && !/\.(?:local|localhost|internal|lan|home|test|invalid|example|arpa)$/i.test(host) && !JOB_BOARDS.test(host);

export function checkRegistry(registry: Registry): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  if (!Array.isArray(registry?.employers)) return ['The registry needs an "employers" list'];
  for (const employer of registry.employers) {
    const label = employer.name || employer.id || 'An employer';
    if (!/^[a-z0-9-]{2,40}$/.test(employer.id ?? '')) problems.push(`${label}: the id must be lowercase letters, numbers and hyphens`);
    if (ids.has(employer.id)) problems.push(`${label}: the id ${employer.id} is used twice`);
    ids.add(employer.id);
    if (!employer.name) problems.push(`${label}: a name is missing`);
    if (!Array.isArray(employer.sources) || employer.sources.length === 0) problems.push(`${label}: add at least one source`);
    for (const source of employer.sources ?? []) {
      if (!/^[a-z0-9-]{2,60}$/.test(source.id ?? '') || ids.has(source.id)) problems.push(`${label}: source ids must be unique, lowercase letters, numbers and hyphens`);
      ids.add(source.id);
      if (!connectors[source.connector]) problems.push(`${label}: "${source.connector}" is not a known connector`);
      if (source.brand !== undefined && (typeof source.brand !== 'string' || !source.brand.trim())) problems.push(`${label}: a brand must be a name`);
      if (!/^https:\/\//.test(source.careersUrl ?? '')) problems.push(`${label}: the careers link must start with https://`);
      if (!Array.isArray(source.hosts) || source.hosts.length === 0) problems.push(`${label}: list the hosts this source may contact`);
      for (const host of [...(source.hosts ?? []), hostOf(source.careersUrl)]) {
        if (!host || !/^(?:\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) problems.push(`${label}: "${host}" is not a valid host`);
        else if (JOB_BOARDS.test(host)) problems.push(`${label}: ${host} is a job board, which this app never uses`);
      }
    }
  }
  return problems;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export function loadRegistry(path: string = config.registryPath): Registry {
  // On a server the list lives on the permanent disk, so edits survive an update. The first start copies it there.
  const shipped = join(ROOT, 'config', 'employers.json');
  if (!existsSync(path) && path !== shipped) {
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(shipped, path);
  }
  const registry = JSON.parse(readFileSync(path, 'utf8')) as Registry;
  const problems = checkRegistry(registry);
  if (problems.length > 0) throw new Error(`The employer registry has problems:\n- ${problems.join('\n- ')}`);
  return registry;
}

export function saveRegistry(registry: Registry, path: string = config.registryPath): void {
  const problems = checkRegistry(registry);
  if (problems.length > 0) throw new Error(problems.join('; '));
  const draft = `${path}.new`;
  writeFileSync(draft, `${JSON.stringify(registry, null, 2)}\n`);
  renameSync(draft, path);
}

export function sourcesOf(registry: Registry): (SourceConfig & { enabled: boolean })[] {
  return registry.employers.flatMap((employer) =>
    employer.sources.map((source) => ({
      id: source.id,
      employerId: employer.id,
      connector: source.connector,
      careersUrl: source.careersUrl,
      method: source.method,
      hosts: source.hosts,
      options: source.options,
      minDelayMs: source.minDelayMs,
      brand: source.brand,
      enabled: employer.enabled !== false && source.enabled !== false,
    })),
  );
}

/** Copies the registry file into the database so scans and jobs can refer to it. A site that is read in a new way counts as not read yet. */
export function syncRegistry(db: DB, registry: Registry): void {
  for (const employer of registry.employers) {
    run(
      db,
      `INSERT INTO employers(id, name, industry, brands) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, industry = excluded.industry, brands = excluded.brands`,
      employer.id, employer.name, employer.industry ?? null, JSON.stringify(employer.brands ?? []),
    );
  }
  const sources = sourcesOf(registry);
  // When the registry says to read other facts from a page, pages that were already read are opened again.
  const factsRead = (options: Record<string, any> | undefined) => JSON.stringify([options?.onPage, options?.visible, options?.placeMeansRemote]);
  for (const source of sources) {
    const before = one(db, 'SELECT config FROM sources WHERE id = ?', source.id);
    const changed = before !== undefined && factsRead(JSON.parse(before.config).options) !== factsRead(source.options);
    if (changed) run(db, "UPDATE postings SET last_fetched_at = '2000-01-01T00:00:00.000Z' WHERE source_id = ?", source.id);
    const settings = JSON.stringify({ hosts: source.hosts, options: source.options, minDelayMs: source.minDelayMs, brand: source.brand });
    run(
      db,
      `INSERT INTO sources(id, employer_id, connector, careers_url, method, config, enabled) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_status = CASE WHEN connector = excluded.connector AND ? = 0 THEN last_status END, employer_id = excluded.employer_id, connector = excluded.connector, careers_url = excluded.careers_url,
         method = excluded.method, config = excluded.config, enabled = excluded.enabled`,
      source.id, source.employerId, source.connector, source.careersUrl, source.method, settings, source.enabled ? 1 : 0, changed ? 1 : 0,
    );
  }
  const known = new Set(sources.map((source) => source.id));
  for (const row of all(db, 'SELECT id FROM sources')) if (!known.has(row.id)) run(db, 'UPDATE sources SET enabled = 0 WHERE id = ?', row.id);
}

export const employerName = (db: DB, id: string): string => (one(db, 'SELECT name FROM employers WHERE id = ?', id)?.name as string | undefined) ?? id;
