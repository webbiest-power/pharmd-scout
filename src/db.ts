import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, config } from './config.ts';

export type DB = DatabaseSync;
export type Row = Record<string, any>;

export function openDb(path: string = config.databasePath): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(readFileSync(join(ROOT, 'db', 'schema.sql'), 'utf8'));
  return db;
}

export const all = (db: DB, sql: string, ...args: any[]): Row[] => db.prepare(sql).all(...args) as Row[];
export const one = (db: DB, sql: string, ...args: any[]): Row | undefined => db.prepare(sql).get(...args) as Row | undefined;
export const run = (db: DB, sql: string, ...args: any[]) => db.prepare(sql).run(...args);

export function insert(db: DB, table: string, row: Row): number {
  const keys = Object.keys(row);
  const result = db
    .prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map((key) => row[key]));
  return Number(result.lastInsertRowid);
}

export function update(db: DB, table: string, row: Row, where: string, ...args: any[]): void {
  const keys = Object.keys(row);
  if (keys.length === 0) return;
  db.prepare(`UPDATE ${table} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE ${where}`)
    .run(...keys.map((key) => row[key]), ...args);
}

export function transaction<T>(db: DB, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = work();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export const getMeta = (db: DB, key: string): string | null =>
  (one(db, 'SELECT value FROM meta WHERE key = ?', key)?.value as string | undefined) ?? null;

export const setMeta = (db: DB, key: string, value: string): void => {
  run(db, 'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
};

export const parseJson = <T>(text: unknown, fallback: T): T => {
  if (typeof text !== 'string') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

/** Ends the program at once on Ctrl+C or a host's stop signal. Everything read so far is already saved. */
export function stopOnSignal(db: DB): void {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      db.close();
      process.exit(0);
    });
  }
}
