import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const num = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) ? value : fallback;
};

export const config = {
  databasePath: process.env.DATABASE_PATH || join(ROOT, 'data', 'scout.db'),
  registryPath: process.env.REGISTRY_PATH || join(ROOT, 'config', 'employers.json'),
  port: num('PORT', 8080),
  adminToken: process.env.ADMIN_TOKEN || '',
  contact: process.env.CONTACT || '',
  /** Employers publish calendar dates. Ages are counted in this time zone. */
  timeZone: process.env.TIME_ZONE || 'America/New_York',
  scanIntervalHours: Math.max(1, num('SCAN_INTERVAL_HOURS', 6)),
  runWorker: process.env.RUN_WORKER !== '0',
  /** Jobs older than this are not opened, because no filter goes further back. */
  windowDays: 30,
  /** An unchanged, non-matching description is read again after this many days. */
  rereadDays: 7,
  /** Unmatched or closed postings are deleted this long after they were last seen. */
  retentionDays: 45,
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'claude-haiku-5-5',
};

export const userAgent = (): string =>
  `PharmDScout/0.1 (personal job search app${config.contact ? `; +${config.contact}` : ''})`;
