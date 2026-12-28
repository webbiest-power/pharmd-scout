// Shared by the server and the browser, so the app, the API and the offline copy always filter the same way.

/** @typedef {{q?:string, view?:string, days?:number, state?:string, license?:string, licensedIn?:string[], degrees?:string[], types?:string[], payMin?:number, payUnlisted?:boolean, hideTitle?:boolean, seen?:boolean, sort?:string}} Filters */

export const DEFAULTS = Object.freeze({
  q: '', view: 'all', days: 7, state: '', license: '', licensedIn: [], degrees: [], types: [], payMin: 0, payUnlisted: false, hideTitle: false, seen: false, sort: 'newest',
});

export const HOURS_PER_YEAR = 2080;

const dayNumber = (date) => Math.round(Date.parse(`${date}T12:00:00Z`) / 86_400_000);

/** Whole calendar days since the employer's posting date. */
export const ageInDays = (postedOn, today) => dayNumber(today) - dayNumber(postedOn);

export const yearlyTop = (pay) => (pay ? pay.max * (pay.unit === 'hour' ? HOURS_PER_YEAR : 1) : 0);

/** Can someone living in this state take the job? "unknown" means the employer did not say. */
export function openToState(job, state) {
  if (job.remote.excludedStates.includes(state)) return 'no';
  if (job.remote.scope === 'nationwide') return 'yes';
  if (job.remote.scope === 'listed states') {
    if (job.remote.states.includes(state)) return 'yes';
    // One state on a label can be the home office. Several labels, or a sentence, are a real list.
    return job.remote.scopeBasis === 'label' && job.remote.states.length === 1 ? 'unknown' : 'no';
  }
  if (job.remote.scope === 'near an office') return job.remote.states.length === 0 || job.remote.states.includes(state) ? 'unknown' : 'no';
  return 'unknown';
}

/** Does the job need a license from a state the person does not hold? */
export function licenseFits(job, held) {
  if (job.license.status !== 'Required' || held.length === 0) return true;
  if (job.license.scope === 'listed states' && job.license.states.length > 0) return job.license.states.some((state) => held.includes(state));
  return true;
}

export function matches(job, filters, today) {
  const f = { ...DEFAULTS, ...filters };
  if (f.view !== 'all' && !job.views.includes(f.view)) return false;
  if (f.seen) {
    if (job.postedOn) return false;
  } else {
    if (!job.postedOn) return false;
    if (ageInDays(job.postedOn, today) > f.days) return false;
  }
  if (f.hideTitle && job.titleSaysPharmacist) return false;
  if (f.degrees.length > 0 && !f.degrees.includes(job.degree.status)) return false;
  if (f.types.length > 0 && !job.employment.some((type) => f.types.includes(type))) return false;
  if (f.license && job.license.status !== f.license) return false;
  if (f.state && openToState(job, f.state) === 'no') return false;
  if (!licenseFits(job, f.licensedIn)) return false;
  if (f.payMin > 0) {
    if (!job.pay) {
      if (!f.payUnlisted) return false;
    } else if (yearlyTop(job.pay) < f.payMin) return false;
  }
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    const text = (job.searchText ?? '').toLowerCase();
    if (!words.every((word) => text.includes(word))) return false;
  }
  return true;
}

/** Newest first. On the same day, jobs a title search would miss come first. */
export function byNewest(a, b) {
  const [left, right] = [a.postedOn ?? a.firstSeenAt.slice(0, 10), b.postedOn ?? b.firstSeenAt.slice(0, 10)];
  if (left !== right) return left < right ? 1 : -1;
  if (a.titleSaysPharmacist !== b.titleSaysPharmacist) return a.titleSaysPharmacist ? 1 : -1;
  return a.title.localeCompare(b.title);
}

/** Jobs a title search would miss: first those that require a PharmD, then the rest. */
const hiddenRank = (job) => (job.titleSaysPharmacist ? 2 : job.degree.status === 'Required' ? 0 : 1);
const lastDay = (job) => job.closesOn ?? '9999';

/** Jobs that tie on the chosen order stay newest first. */
const ORDERS = {
  newest: byNewest,
  hidden: (a, b) => hiddenRank(a) - hiddenRank(b) || byNewest(a, b),
  pay: (a, b) => yearlyTop(b.pay) - yearlyTop(a.pay) || byNewest(a, b),
  closing: (a, b) => (lastDay(a) === lastDay(b) ? byNewest(a, b) : lastDay(a) < lastDay(b) ? -1 : 1),
};

export const applyFilters = (jobs, filters, today) => jobs.filter((job) => matches(job, filters, today)).sort(ORDERS[filters.sort] ?? byNewest);

const dayName = (day, weekday) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday, ...(weekday === 'long' ? { month: 'short', day: 'numeric' } : {}), timeZone: 'UTC' });

/**
 * Why a short period has no jobs: how much was read from those days, how that compares with the days before, and when
 * the newest job that fits was posted. `instead` is the shortest period that does have one. Only pages that show unclear
 * jobs to everyone pass on how many there are.
 */
export function whyEmpty(days, { readByDay, unclearByDay, newestOn = null }, today) {
  const back = (count) => new Date(Date.parse(`${today}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10);
  const count = (number) => number.toLocaleString('en-US');
  const within = (byDay) => Object.entries(byDay ?? {}).filter(([day]) => ageInDays(day, today) <= days).reduce((total, [, jobs]) => total + jobs, 0);
  const [read, unclear] = [within(readByDay), within(unclearByDay)];
  const lines = [];
  if (readByDay && read === 0) lines.push('The app has not read any job from these days yet.');
  else if (read > 0) lines.push(`The app read ${count(read)} ${read === 1 ? 'job' : 'jobs'} of any kind posted since ${dayName(back(days), 'long')}. None ${read === 1 ? 'fits' : 'fit'}.`);
  if (unclear > 0) lines.push(`${unclear === 1 ? 'One is' : `${count(unclear)} are`} unclear. You find ${unclear === 1 ? 'it' : 'them'} under Sources.`);
  if (newestOn) lines.push(`The newest one that fits is from ${dayName(newestOn, 'long')}.`);
  const week = [6, 5, 4, 3, 2, 1, 0].map(back);
  return {
    lines,
    byDay: read > 0 && days < 7 ? `Jobs read, by posting day: ${week.map((day) => `${dayName(day, 'short')} ${count(readByDay[day] ?? 0)}`).join(', ')}.` : '',
    instead: newestOn ? [7, 30].find((period) => period > days && ageInDays(newestOn, today) <= period) ?? null : null,
  };
}

/** Counts each job once, however many views it fits. */
export function summarize(jobs) {
  const missed = jobs.filter((job) => !job.titleSaysPharmacist);
  const byDegree = { Required: 0, Accepted: 0, Preferred: 0, Unspecified: 0 };
  for (const job of missed) byDegree[job.degree.status] += 1;
  return { total: jobs.length, missedByTitleSearch: missed.length, missedByDegree: byDegree };
}

/** Reads filters from a web address, ignoring anything it does not recognize. */
export function fromParams(params) {
  const list = (key) => (params.get(key) ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const days = Number(params.get('days'));
  const payMin = Number(params.get('payMin'));
  return {
    q: (params.get('q') ?? '').slice(0, 120),
    view: ['all', 'hidden', 'eligible', 'pharmacist'].includes(params.get('view')) ? params.get('view') : 'all',
    days: [1, 2, 7, 30].includes(days) ? days : 7,
    state: /^[A-Z]{2}$/.test(params.get('state') ?? '') ? params.get('state') : '',
    license: ['Required', 'Accepted', 'Preferred', 'Not required', 'Not stated'].includes(params.get('license')) ? params.get('license') : '',
    licensedIn: list('licensedIn').filter((code) => /^[A-Z]{2}$/.test(code)),
    degrees: list('degrees').filter((item) => ['Required', 'Accepted', 'Preferred', 'Unspecified'].includes(item)),
    types: list('types').filter((item) => ['Full time', 'Part time', 'PRN', 'Contract', 'Temporary', 'Not stated'].includes(item)),
    payMin: Number.isFinite(payMin) && payMin > 0 ? payMin : 0,
    payUnlisted: params.get('payUnlisted') === '1',
    hideTitle: params.get('hideTitle') === '1',
    seen: params.get('seen') === '1',
    sort: Object.hasOwn(ORDERS, params.get('sort') ?? '') ? params.get('sort') : 'newest',
  };
}

export function toParams(filters) {
  const params = new URLSearchParams();
  const f = { ...DEFAULTS, ...filters };
  for (const [key, value] of Object.entries(f)) {
    if (JSON.stringify(value) === JSON.stringify(DEFAULTS[key])) continue;
    params.set(key, Array.isArray(value) ? value.join(',') : value === true ? '1' : String(value));
  }
  return params;
}
