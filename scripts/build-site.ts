import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { config, ROOT } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { onePage, pageData, READ_ONLY, reportData, reportPage, tabsOf, web } from './one-page.ts';

/**
 * Builds a small website from the jobs in the database: the list, the filters and the source page, without a server.
 * Free hosts such as GitHub Pages can show it. Every address in it is relative, so it works in any folder.
 *
 *   npm run site                 writes the folder "site"
 *   npm run site -- --out dir    writes another folder
 *   npm run site -- --data file  uses a saved copy of the page's data instead of the database
 */
const { values } = parseArgs({ options: { out: { type: 'string' }, data: { type: 'string' } } });
const out = values.out ?? join(ROOT, 'site');
const now = new Date();
const data: ReturnType<typeof pageData> = values.data ? JSON.parse(readFileSync(values.data, 'utf8')) : pageData(openDb(), now);

// On GitHub, the page can point to the button that starts a new search.
const repository = process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}` : null;

const page = onePage({
  title: 'PharmD Scout',
  head: `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="Fully remote U.S. jobs for pharmacists and PharmD graduates, taken straight from employers' own sites, with the wording that proves each one fits.">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#f2a33a">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="PharmD Scout">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">`,
  icon: 'icons/icon.svg',
  font: 'fonts/text.woff2',
  tabs: tabsOf(),
  reword: READ_ONLY,
  data: { ...data, report: reportData(), site: true, timeZone: config.timeZone, builtAt: now.toISOString(), repository },
  before: `{
  // The page can be opened long after it was made. So the date is the reader's, and jobs that have ended since drop out.
  const site = globalThis.SCOUT_PREVIEW;
  site.today = new Intl.DateTimeFormat('en-CA', { timeZone: site.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  site.jobs = site.jobs.filter((job) => !(job.closesOn && !job.closesEstimated && job.closesOn < site.today) && !(job.postedOn && filter.ageInDays(job.postedOn, site.today) > 30));
  site.meta.monthTotal = site.jobs.filter((job) => job.postedOn).length;
  site.meta.newestOn = site.jobs.map((job) => job.postedOn).filter(Boolean).sort().at(-1) ?? null;
}`,
  after: `${reportPage()}
{
  const { h } = view;
  const { builtAt, repository } = globalThis.SCOUT_PREVIEW;
  const search = repository ? h('a', { href: \`\${repository}/actions/workflows/find-jobs.yml\`, target: '_blank', rel: 'noopener noreferrer' }, 'Start a search on GitHub') : null;
  if (search) document.getElementById('status-note').after(h('p', {}, 'Searches run by themselves, about three times a day. ', search.cloneNode(true), '.'));
  const days = Math.floor((Date.now() - Date.parse(builtAt)) / 86_400_000);
  if (days >= 2) document.querySelector('#app .summary').after(h('p', { class: 'notice' }, \`This list is \${days} days old, so some jobs may have closed. \`, search ? [search, '.'] : ''));

  // Opened again after a while, the app loads the newest list. Your filters are kept in the address.
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) left = Date.now();
    else if (left > 0 && Date.now() - left > 30 * 60_000) location.reload();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}`,
});

mkdirSync(out, { recursive: true });
for (const folder of ['icons', 'fonts']) cpSync(join(ROOT, 'web', folder), join(out, folder), { recursive: true });
writeFileSync(join(out, 'index.html'), page);
writeFileSync(join(out, 'sw.js'), readFileSync(join(ROOT, 'scripts', 'site-sw.js')));
writeFileSync(join(out, 'manifest.webmanifest'), web('manifest.webmanifest').replace(/": "\//g, '": "./'));
console.log(`${out}: ${data.jobs.length} jobs, ${Math.round(page.length / 1024)} KB`);
