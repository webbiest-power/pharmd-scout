import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, ROOT } from '../src/config.ts';
import { all, type DB } from '../src/db.ts';
import { lastScan, monthTotal, newestOn, publishedJobs, readByDay, reviewQueue, sourceStatus, today, type JobCard } from '../src/feed.ts';

/**
 * Packs the app and the source page into one HTML document that needs no server.
 * It uses the app's own files and the jobs in the database, so what you see is what the app shows.
 */
export const web = (name: string): string => readFileSync(join(ROOT, 'web', name), 'utf8');

// Keyword search needs the posting's words, but the page should not carry whole postings. A sorted word list does both.
const wordsOf = (text: string): string => [...new Set(text.toLowerCase().match(/[a-z0-9][a-z0-9.+/-]*/g) ?? [])].sort().join(' ');

export function pageData(db: DB, now: Date) {
  const jobs: JobCard[] = publishedJobs(db, now).map((job) => ({ ...job, searchText: `${job.title.toLowerCase()} ${job.employer.toLowerCase()} ${(job.brand ?? '').toLowerCase()} ${wordsOf(job.searchText ?? '')}` }));
  const employers = all(db, 'SELECT DISTINCT e.name FROM sources s JOIN employers e ON e.id = s.employer_id WHERE s.enabled = 1 ORDER BY e.name COLLATE NOCASE').map((row) => row.name as string);
  const review = reviewQueue(db);
  const unclearByDay: Record<string, number> = {};
  for (const { posted_on: day } of review) if (day) unclearByDay[day] = (unclearByDay[day] ?? 0) + 1;
  return {
    today: today(now),
    jobs,
    meta: { lastScan: lastScan(db), employers, monthTotal: monthTotal(jobs), newestOn: newestOn(jobs), readByDay: readByDay(db, now), unclearByDay },
    status: { sources: sourceStatus(db), review, linkProblems: [], scan: lastScan(db), aiReview: Boolean(config.anthropicKey) },
  };
}

const audit = (name: string) => JSON.parse(readFileSync(join(ROOT, 'audit', name), 'utf8'));

/** The checks behind the report page. Without them, the page has no report. */
export function reportData() {
  if (!['trust-live.json', 'recall-live.json', 'answer-key-live.json', 'tests.json'].every((name) => existsSync(join(ROOT, 'audit', name)))) return null;
  const sets = [1, 2, 3].map((set) => audit(`results/hand-read-${set}-before.json`));
  const sum = (field: string): number => sets.reduce((total, set) => total + set[field], 0);
  return {
    trust: audit('trust-live.json'), recall: audit('recall-live.json'), key: audit('answer-key-live.json'), tests: audit('tests.json'),
    firstTry: { read: sum('matchesExpected') + sum('othersExpected'), matchesExpected: sum('matchesExpected'), matchesShown: sum('matchesShown') },
  };
}
export const reportPage = (): string => (reportData() ? readFileSync(join(ROOT, 'scripts', 'report-page.js'), 'utf8') : '');
export const tabsOf = () => [{ id: 'app', label: 'Jobs' }, { id: 'status', label: 'Sources' }, ...(reportData() ? [{ id: 'report', label: 'Report' }] : [])];

/** Nobody can sign in on a page without a server, so unclear jobs are only listed there. */
export const READ_ONLY: [string, string][] = [
  ['Needs your decision', 'Unclear jobs'],
  ['so they stay out of the feed until you decide.', 'so they stay out of the list. Read the posting to decide for yourself.'],
  ['<h2 class="section-title">Links that did not pass</h2>\n      <ul class="jobs" id="links"></ul>', '<ul id="links" hidden></ul>'],
];

/** Turns each module into a function that returns its exports, so the files can share one script tag. */
const asFunction = (name: string): string => {
  const source = web(`${name}.js`);
  const exported = [...source.matchAll(/^export (?:const|function|async function) (\w+)/gm)].map((match) => match[1]);
  const body = source.replace(/^import \{([^}]+)\} from '\.\/(\w+)\.js';$/gm, 'const {$1} = $2;').replace(/^export /gm, '');
  return `const ${name} = (() => {\n${body}\nreturn { ${exported.join(', ')} };\n})();`;
};

const between = (html: string, start: string, end: string) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)) + end.length);
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export interface OnePage {
  title: string;
  /** Lines for the head that only this kind of page needs. */
  head: string;
  icon: string;
  font: string;
  /** Pages the buttons at the top switch between. The first one is shown. */
  tabs: { id: string; label: string }[];
  /** A note under the summary. */
  notice?: string;
  /** Wording on the source page that only fits the running app, with what to say instead. */
  reword: [string, string][];
  data: object;
  /** Code that runs after the filter and card code, and before the app starts. */
  before?: string;
  /** Code that runs once the pages are in place. */
  after?: string;
}

export function onePage(page: OnePage): string {
  const jobs = between(web('index.html'), '<main', '</main>');
  let status = between(web('status.html'), '<main', '</main>').replace('<main class="wrap" id="status">', '<main class="wrap" id="status" hidden>');
  for (const [from, to] of page.reword) {
    if (!status.includes(from)) throw new Error(`The source page no longer says "${from}"`);
    status = status.replace(from, to);
  }
  const extra = page.tabs.filter(({ id }) => id !== 'app' && id !== 'status').map(({ id }) => `<main class="wrap" id="${id}" hidden></main>\n`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(page.title)}</title>
${page.head}
<link rel="icon" href="${page.icon}">
<style>${web('styles.css').replace('url("/fonts/text.woff2")', `url("${page.font}")`)}</style>
</head>
<body>
<header class="vial"><div class="wrap bar"><span class="brand"><img src="${page.icon}" alt="" width="34" height="34">PharmD Scout</span></div>
<nav class="wrap preview-nav" aria-label="Pages">${page.tabs.map(({ id, label }, index) => `<button type="button" data-page="${id}"${index === 0 ? ' aria-current="page"' : ''}>${escape(label)}</button>`).join('')}</nav></header>
${page.notice ? jobs.replace('</section>', `</section>\n<p class="notice">${escape(page.notice)}</p>`) : jobs}
${status}
${extra}${between(web('index.html'), '<footer', '</footer>')}
<script type="application/json" id="data">${JSON.stringify(page.data).replace(/</g, '\\u003c')}</script>
<script type="module">
globalThis.SCOUT_PREVIEW = JSON.parse(document.getElementById('data').textContent);
${asFunction('filter')}
${asFunction('view')}
${page.before ?? ''}
${asFunction('app')}
${asFunction('status').replace('const status =', 'const statusPage =')}
const tabs = [...document.querySelectorAll('[data-page]')];
const showPage = (name) => {
  for (const tab of tabs) {
    document.getElementById(tab.dataset.page).hidden = tab.dataset.page !== name;
    if (tab.dataset.page === name) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
};
for (const tab of tabs) tab.addEventListener('click', () => showPage(tab.dataset.page));
${page.after ?? ''}
</script>
</body>
</html>
`;
}
