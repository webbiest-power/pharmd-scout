import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { summarize } from '../web/filter.js';
import { ROOT } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { today } from '../src/feed.ts';
import { onePage, pageData, web } from './one-page.ts';

/**
 * Builds one HTML file with the app, the source page and the test results. It opens without a server.
 *
 *   npm run preview -- --at 2026-12-27T12:52:00Z --tests 199 --note "Why this is a preview"
 */
const { values } = parseArgs({ options: { at: { type: 'string' }, out: { type: 'string' }, tests: { type: 'string' }, note: { type: 'string' } } });
const now = values.at ? new Date(values.at) : new Date();
const audit = (name: string) => JSON.parse(readFileSync(join(ROOT, 'audit', name), 'utf8'));

const data = pageData(openDb(), now);
const { jobs } = data;
const week = summarize(jobs.filter((job) => job.postedOn && (Date.parse(today(now)) - Date.parse(job.postedOn)) / 86_400_000 <= 7));
const tests = {
  count: Number(values.tests ?? 0), week, month: summarize(jobs), recall: audit('recall-result.json'), key: audit('answer-key.json'),
  trust: audit('trust-check.json'), facts: { before: audit('results/facts-before.json'), after: audit('results/facts-after.json') },
  handRead: [1, 2, 3].map((set) => ({ before: audit(`results/hand-read-${set}-before.json`), after: audit(`results/hand-read-${set}-after.json`) })),
};

const page = onePage({
  title: 'PharmD Scout Preview',
  head: `<meta name="claude:search" content="Preview of PharmD Scout, a phone-first job search app for pharmacists. Shows remote U.S. jobs for pharmacists and PharmD graduates from ${new Set(jobs.map((job) => job.employer)).size} employers, including CVS Health, Centene, Humana, Cencora and Eli Lilly, with the wording that proves each one fits, plus the full employer list and a report on what was tested.">
<meta name="viewport" content="width=device-width, initial-scale=1">`,
  icon: `data:image/svg+xml;base64,${Buffer.from(web('icons/icon.svg')).toString('base64')}`,
  font: `data:font/woff2;base64,${readFileSync(join(ROOT, 'web', 'fonts', 'text.woff2')).toString('base64')}`,
  tabs: [{ id: 'app', label: 'Jobs' }, { id: 'status', label: 'Sources' }, { id: 'tests', label: 'Report' }],
  notice: values.note ?? 'Preview of the app with the jobs in its database.',
  reword: [['stay out of the feed until you decide.', 'stay out of the feed. In the running app, you show or drop each one here.']],
  data: { ...data, tests },
  after: `${readFileSync(join(ROOT, 'scripts', 'preview-tests.js'), 'utf8')}
// Keeps a reader's page and filters when a newer version of this preview is published.
globalThis.claude?.hot?.snapshot(() => ({ page: tabs.find((tab) => tab.hasAttribute('aria-current')).dataset.page, filters: app.currentFilters() }));
globalThis.claude?.hot?.ready?.((kept) => {
  if (kept?.filters) app.change(kept.filters);
  if (kept?.page) showPage(kept.page);
});`,
});

const out = values.out ?? join(ROOT, 'dist', 'preview.html');
mkdirSync(join(out, '..'), { recursive: true });
writeFileSync(out, page);
console.log(`${out}: ${jobs.length} jobs, ${Math.round(page.length / 1024)} KB`);
