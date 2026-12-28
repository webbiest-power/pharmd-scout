import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { onePage, pageData, READ_ONLY, reportData, reportPage, tabsOf, web } from './one-page.ts';

/**
 * Builds one HTML file with the job list, the source page and the report. It opens without a server and does not change.
 *
 *   npm run preview                                       from the database
 *   npm run preview -- --data file --live https://...     from a saved copy of the live page's data, with a link to that page
 */
const { values } = parseArgs({ options: { at: { type: 'string' }, out: { type: 'string' }, data: { type: 'string' }, live: { type: 'string' } } });
const now = values.at ? new Date(values.at) : new Date();
const data: ReturnType<typeof pageData> = values.data ? JSON.parse(readFileSync(values.data, 'utf8')) : pageData(openDb(), now);
const { jobs } = data;

const page = onePage({
  title: 'PharmD Scout Preview',
  head: `<meta name="claude:search" content="Copy of PharmD Scout, a phone-first job search app for pharmacists. Shows remote U.S. jobs for pharmacists and PharmD graduates from ${new Set(jobs.map((job) => job.employer)).size} employers, with the wording that proves each one fits, plus the full employer list and a report on what was tested.">
<meta name="viewport" content="width=device-width, initial-scale=1">`,
  icon: `data:image/svg+xml;base64,${Buffer.from(web('icons/icon.svg')).toString('base64')}`,
  font: `data:font/woff2;base64,${readFileSync(join(ROOT, 'web', 'fonts', 'text.woff2')).toString('base64')}`,
  tabs: tabsOf(),
  reword: READ_ONLY,
  // The live page's data says that it is a page of its own. This copy is not.
  data: { ...data, site: false, report: reportData(), copiedAt: now.toISOString(), live: values.live ?? null },
  after: `${reportPage()}
{
  const { h } = view;
  const { copiedAt, live } = globalThis.SCOUT_PREVIEW;
  document.querySelector('#app .summary').after(h('p', { class: 'notice' }, \`This is a copy from \${view.timeLabel(copiedAt)}. Some jobs may have closed since. \`, live ? ['The live page updates itself: ', h('a', { href: live, target: '_blank', rel: 'noopener noreferrer' }, live.replace(/^https:\\/\\/|\\/$/g, '')), '.'] : ''));
}
// Keeps a reader's page and filters when a newer version of this copy is saved.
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
