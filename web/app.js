import { applyFilters, DEFAULTS, fromParams, summarize, toParams, whyEmpty } from './filter.js';
import { h, jobLabel, listOf, shortTime, STATES, timeLabel } from './view.js';

const $ = (id) => document.getElementById(id);
const VIEWS = [
  ['all', 'All jobs', ''],
  ['hidden', 'Hidden PharmD', 'A PharmD is required, but the title does not say “pharmacist.”'],
  ['eligible', 'PharmD eligible', 'The employer accepts or prefers a PharmD, or a pharmacist among others.'],
  ['pharmacist', 'Pharmacist jobs', 'The employer wants a pharmacist or requires the license.'],
];
const PERIOD = { 1: 'the last 24 hours', 2: 'the last 48 hours', 7: 'the last 7 days', 30: 'the last 30 days' };
const SAVED = 'scout-jobs-v1';

let filters = fromParams(new URLSearchParams(location.search));
let latest = null;
let request = 0;

// The preview and the free web page have no server. They hand their jobs over here and everything else works the same way.
const preview = globalThis.SCOUT_PREVIEW ?? null;

const getJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'The server did not answer');
  return response.json();
};

/** Asks the server. If it cannot be reached, uses the copy saved on this device. */
async function load(asked) {
  // Counts for every kind of job come from one answer, so the kind and the title switch are applied here.
  const query = { ...asked, view: 'all', hideTitle: false };
  if (preview) return { today: preview.today, jobs: applyFilters(preview.jobs, query, preview.today), meta: preview.meta, offline: false };
  try {
    const [answer, meta] = await Promise.all([getJson(`/api/jobs?${toParams(query)}`), getJson('/api/meta')]);
    save();
    return { today: answer.today, jobs: answer.jobs, meta, offline: false };
  } catch (error) {
    const saved = await readSaved();
    if (!saved) throw error;
    const searchable = saved.jobs.map((job) => ({ ...job, searchText: `${job.title} ${job.employer} ${job.brand ?? ''} ${job.why} ${job.evidence.qualification.map((item) => item.text).join(' ')}` }));
    return { today: saved.today, jobs: applyFilters(searchable, query, saved.today), meta: saved.meta, offline: true, savedAt: saved.savedAt };
  }
}

/** Keeps the last 30 days on this device, so the list still opens without a connection. */
async function save() {
  try {
    const [answer, undated, meta] = await Promise.all([getJson('/api/jobs?days=30'), getJson('/api/jobs?seen=1'), getJson('/api/meta')]);
    const body = JSON.stringify({ today: answer.today, jobs: [...answer.jobs, ...undated.jobs], meta, savedAt: new Date().toISOString() });
    await (await caches.open(SAVED)).put('/saved', new Response(body));
  } catch {
    // Saving is a convenience. Private browsing and full storage are fine.
  }
}
async function readSaved() {
  try {
    const hit = await (await caches.open(SAVED)).match('/saved');
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A few employers are named. More than that are counted, and "Which employers?" lists them. */
const FEW = 3;
const named = (names, all) => (names.length <= FEW ? listOf(names, 'and') : `${names.length} of ${all.length} employers`);

const noListRead = ({ lastScan, employers }) => new Set([...lastScan.failed, ...(lastScan.waiting ?? [])]).size === employers.length;

function renderSummary(jobs, data) {
  const { total, missedByTitleSearch: missed, missedByDegree } = summarize(jobs);
  const found = total - missed;
  const period = filters.seen ? 'the undated list' : PERIOD[filters.days];
  const { lastScan } = data.meta;
  const readAt = lastScan.finishedAt ?? lastScan.cutOffAt;
  const nothingRead = readAt && noListRead(data.meta);
  $('headline').textContent =
    total === 0 && nothingRead ? 'No employer could be read'
    : total === 0 && !readAt ? 'The first scan is not done yet'
    : total === 0 ? `No matching jobs from ${period}`
    : missed === 0 ? `${plural(total, 'job')} from ${period}`
    : missed === total ? `A title search misses ${total === 1 ? 'this job' : total === 2 ? 'both of these jobs' : `all ${total} of these jobs`}`
    : `A title search misses ${missed} of these ${total} jobs`;
  const showBar = total > 0 && missed > 0;
  $('capsule').hidden = !showBar;
  $('capsule-key').hidden = !showBar;
  if (showBar) {
    const [left, right] = $('capsule').children;
    left.style.flexGrow = String(missed);
    right.style.flexGrow = String(found);
    $('key-miss').textContent = `${missed === 1 ? '1 title never says' : `${missed} titles never say`} “pharmacist”`;
    $('key-find').textContent = found > 0 ? `${found} ${found === 1 ? 'does' : 'do'}` : '';
  }
  const parts = [['Required', 'required'], ['Accepted', 'accepted'], ['Preferred', 'preferred'], ['Unspecified', 'not named']].filter(([status]) => missedByDegree[status] > 0).map(([status, word]) => `${word} ${missedByDegree[status]}`);
  $('split').textContent = showBar && parts.length > 0 ? `PharmD ${parts.join(', ')}` : '';

  const lines = [];
  if (data.offline) lines.push(`You are offline. These jobs were saved ${timeLabel(data.savedAt)} and their links have not been checked since.`);
  else if (lastScan.running) lines.push('A scan is running now.');
  if (!readAt) lines.push('Likely matches show within minutes. Reading every job can take a few hours the first time.');
  else if (lastScan.cutOffAt && !data.offline) lines.push(`Straight from employers’ own sites, last updated ${timeLabel(lastScan.cutOffAt)}. The full lists are still being read, so more jobs can show up.`);
  else if (!data.offline) lines.push(`${lastScan.byHand ? 'Copied by hand' : nothingRead ? 'Last tried' : 'Straight from employers’ own sites, last updated'} ${timeLabel(readAt)}.`);
  if (nothingRead) lines.push('No list has been read, so this says nothing about open jobs. The app will try again by itself.');
  else if (readAt) {
    const { employers } = data.meta;
    if (lastScan.failed.length > 0) lines.push(`Could not read ${named(lastScan.failed, employers)}. They may still have jobs for you.`);
    if (lastScan.waiting?.length > 0) lines.push(`${named(lastScan.waiting, employers)} ${lastScan.waiting.length === 1 ? 'is' : 'are'} not scanned yet.`);
    if (lastScan.partial.length === employers.length) lines.push('Only part of each employer’s list was read, so there may be more.');
    else if (lastScan.partial.length > 0) lines.push(`${named(lastScan.partial, employers)} ${lastScan.partial.length === 1 ? 'was' : 'were'} only partly read, so there may be more.`);
  }
  $('checked').textContent = lines.join(' ');
  const { employers } = data.meta;
  const unread = new Set([...lastScan.failed, ...(lastScan.waiting ?? [])]).size;
  const when = data.offline ? `Offline, saved ${shortTime(data.savedAt)}` : readAt ? `Updated ${shortTime(readAt)}` : 'The first scan is running';
  $('updated').textContent = readAt ? `${when}, ${unread === 0 ? (employers.length === 1 ? '1 employer' : `all ${employers.length} employers`) : `${employers.length - unread} of ${employers.length} employers`} read` : when;
  // Bad news is not left for a tap.
  if (data.offline || nothingRead || !readAt) $('coverage').open = true;
  renderCoverage(data.meta);
}

function renderCoverage({ lastScan, employers }) {
  const groups = [['Partly read', lastScan.partial], ['Could not be read', lastScan.failed], ['Not scanned yet', lastScan.waiting ?? []]];
  const known = new Set(groups.flatMap(([, names]) => names));
  groups.unshift(['Fully read', employers.filter((name) => !known.has(name))]);
  $('coverage-lists').hidden = !(lastScan.finishedAt ?? lastScan.cutOffAt) || !groups.slice(1).some(([, names]) => names.length > FEW);
  $('coverage-lists').replaceChildren(...groups.filter(([, names]) => names.length > 0).map(([label, names]) => h('div', {}, h('dt', {}, `${label} (${names.length})`), h('dd', {}, names.join(', ')))));
}

/** The default view covers a week. This says how much more a month holds. */
function renderOlder(jobs, data) {
  const plain = activeCount() === 0 && !filters.q && filters.view === 'all' && !filters.hideTitle;
  const more = plain ? (data.meta.monthTotal ?? 0) - jobs.length : null;
  $('older').hidden = filters.seen || filters.days >= 30 || jobs.length === 0 || more === 0;
  if ($('older').hidden) return;
  $('older').replaceChildren(
    h('p', {}, more === null ? 'Older jobs may fit too.' : `${plural(more, 'older job')} from the last 30 days ${more === 1 ? 'fits' : 'fit'} too.`),
    h('button', { type: 'button', class: 'solid', onclick: () => { change({ days: 30 }); $('app').scrollIntoView({ block: 'start' }); } }, 'Show the last 30 days'),
  );
}

function renderViews(jobs) {
  $('views').replaceChildren(
    ...VIEWS.map(([id, name]) => {
      const count = id === 'all' ? jobs.length : jobs.filter((job) => job.views.includes(id)).length;
      return h('button', { type: 'button', 'aria-pressed': String(filters.view === id), onclick: () => change({ view: id }) }, name, h('b', {}, String(count)));
    }),
  );
  $('view-note').textContent = VIEWS.find(([id]) => id === filters.view)[2];
  $('view-note').hidden = !$('view-note').textContent;
}

/** Every filter in use, as a button that takes it away. */
function renderActive() {
  const without = (key, value) => ({ [key]: filters[key].filter((item) => item !== value) });
  const used = [
    filters.q && [`“${filters.q}”`, { q: '' }],
    filters.state && [`Live in ${filters.state}`, { state: '' }],
    ...filters.licensedIn.map((code) => [`License ${code}`, without('licensedIn', code)]),
    filters.license && [`License ${filters.license.toLowerCase()}`, { license: '' }],
    ...filters.degrees.map((degree) => [degree === 'Unspecified' ? 'PharmD not named' : `PharmD ${degree.toLowerCase()}`, without('degrees', degree)]),
    ...filters.types.map((type) => [type === 'Not stated' ? 'Job type not stated' : type, without('types', type)]),
    filters.payMin > 0 && [`$${filters.payMin.toLocaleString('en-US')}+`, { payMin: 0, payUnlisted: false }],
    filters.seen && ['No posting date', { seen: false }],
  ].filter(Boolean);
  $('active').replaceChildren(...used.map(([name, next]) => h('li', {}, h('button', { type: 'button', 'aria-label': `Remove filter ${name}`, onclick: () => change(next) }, `${name} ✕`))));
}

const activeCount = () =>
  Number(Boolean(filters.state)) + Number(filters.licensedIn.length > 0) + Number(Boolean(filters.license)) + Number(filters.degrees.length > 0) +
  Number(filters.types.length > 0) + Number(filters.payMin > 0) + Number(filters.seen);

function render(data) {
  latest = data;
  const shownFor = (extra) => applyFilters(data.jobs.map((job) => ({ ...job, searchText: filters.q })), { ...filters, ...extra }, data.today);
  const everything = shownFor({ view: 'all', hideTitle: false });
  const jobs = shownFor({});
  renderSummary(everything, data);
  renderViews(shownFor({ view: 'all' }));
  $('jobs').replaceChildren(...jobs.map((job) => jobLabel(job, data.today, jobs.length === 1)));
  const button = $('filters-button');
  button.textContent = activeCount() > 0 ? `Filters (${activeCount()})` : 'Filters';
  $('filters-done').textContent = jobs.length === 1 ? 'Show 1 job' : `Show ${jobs.length} jobs`;

  renderActive();
  renderOlder(jobs, data);
  $('empty').hidden = jobs.length > 0;
  if (jobs.length === 0) {
    const longer = !filters.seen && filters.days < 30;
    const { lastScan } = data.meta;
    const waiting = data.jobs.length === 0 && (!(lastScan.finishedAt ?? lastScan.cutOffAt) || noListRead(data.meta));
    // Only the period keeps the list empty. Then the page says what was read, and when the newest job was posted.
    const onlyDays = !waiting && !filters.seen && activeCount() === 0 && !filters.q && filters.view === 'all' && !filters.hideTitle;
    const why = onlyDays ? whyEmpty(filters.days, data.meta, data.today) : null;
    if (why) {
      $('empty').replaceChildren(
        h('h2', {}, `Nothing that fits was posted in ${PERIOD[filters.days]}`),
        ...[...why.lines, why.byDay].filter(Boolean).map((line) => h('p', {}, line)),
        ...(why.instead ? [h('button', { type: 'button', class: 'solid', onclick: () => change({ days: why.instead }) }, `Show ${PERIOD[why.instead]}`)] : []),
      );
    } else $('empty').replaceChildren(
      h('h2', {}, waiting ? 'No jobs to show yet' : filters.seen ? 'Every job has a posting date' : 'Nothing fits these choices'),
      h('p', {}, waiting ? 'Jobs appear here as soon as an employer’s list has been read.' : filters.seen ? 'Jobs appear here only when the employer gives no date.' : longer ? 'Look further back, or clear your filters.' : 'Clear a filter to see more.'),
      ...(waiting ? [] : [
        ...(longer ? [h('button', { type: 'button', class: 'solid', onclick: () => change({ days: 30 }) }, 'Show the last 30 days')] : []),
        h('button', { type: 'button', class: 'plain', onclick: clear }, 'Clear filters'),
      ]),
    );
  }
}

async function refresh() {
  const mine = (request += 1);
  try {
    const data = await load(filters);
    if (mine === request) render(data);
  } catch (error) {
    if (mine !== request) return;
    $('headline').textContent = 'Jobs could not load';
    $('checked').textContent = `${error.message}. Check your connection, then reload the page.`;
  }
}

function fillForm() {
  $('q').value = filters.q;
  for (const input of document.querySelectorAll('input[name="days"]')) input.checked = Number(input.value) === filters.days;
  $('state').value = filters.state;
  $('license').value = filters.license;
  $('payMin').value = String(filters.payMin);
  $('payUnlisted').checked = filters.payUnlisted;
  $('pay-unlisted-row').hidden = filters.payMin === 0;
  $('seen').checked = filters.seen;
  $('hideTitle').checked = filters.hideTitle;
  $('sort').value = filters.sort;
  for (const name of ['degrees', 'types']) for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.checked = filters[name].includes(input.value);
  $('licensed').replaceChildren(
    ...filters.licensedIn.map((code) =>
      h('li', {}, h('button', { type: 'button', 'aria-label': `Remove ${STATES[code]}`, onclick: () => change({ licensedIn: filters.licensedIn.filter((item) => item !== code) }) }, `${STATES[code]} ✕`))),
  );
}

export const currentFilters = () => filters;

export function change(next) {
  filters = { ...filters, ...next };
  const query = toParams(filters).toString();
  if (!preview || preview.site) history.replaceState(null, '', query ? `?${query}` : location.pathname);
  fillForm();
  const onlyLocal = latest && Object.keys(next).every((key) => ['view', 'hideTitle', 'sort'].includes(key));
  if (onlyLocal) render(latest);
  else refresh();
}

function clear() {
  change({ ...DEFAULTS, licensedIn: [], degrees: [], types: [], days: filters.days, sort: filters.sort, view: 'all' });
}

const options = (first) => [h('option', { value: '' }, first), ...Object.entries(STATES).map(([code, name]) => h('option', { value: code }, name))];
$('state').append(...options('Any state'));
$('licensed-add').append(...options('Add a state'));

let typing;
$('q').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => change({ q: $('q').value.trim() }), 250);
});
$('tools').addEventListener('submit', (event) => {
  event.preventDefault();
  change({ q: $('q').value.trim() });
  $('q').blur();
});
$('tools').addEventListener('change', (event) => {
  const { name, id, value, checked } = event.target;
  if (id === 'licensed-add') {
    if (value && !filters.licensedIn.includes(value)) change({ licensedIn: [...filters.licensedIn, value] });
    event.target.value = '';
  } else if (name === 'days') change({ days: Number(value) });
  else if (name === 'degrees' || name === 'types') change({ [name]: [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value) });
  else if (name === 'payMin') change({ payMin: Number(value) });
  else if (name === 'payUnlisted' || name === 'seen') change({ [name]: checked });
  else if (name === 'state' || name === 'license') change({ [name]: value });
});
$('hideTitle').addEventListener('change', (event) => change({ hideTitle: event.target.checked }));
$('sort').addEventListener('change', (event) => change({ sort: event.target.value }));
$('clear').addEventListener('click', clear);
// The private preview is not an app of its own.
$('install').hidden = Boolean(preview && !preview.site) || matchMedia('(display-mode: standalone)').matches;

const showFilters = (open) => {
  $('filters').hidden = !open;
  $('filters-button').setAttribute('aria-expanded', String(open));
};
$('filters-button').addEventListener('click', () => showFilters($('filters').hidden));
$('filters-done').addEventListener('click', () => {
  showFilters(false);
  $('views').scrollIntoView({ block: 'start' });
  $('jobs').focus({ preventScroll: true });
});

fillForm();
refresh();

if (!preview) {
  // Come back to a fresh list after the app has been in the background.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (Date.now() - hiddenAt > 5 * 60_000) refresh();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
