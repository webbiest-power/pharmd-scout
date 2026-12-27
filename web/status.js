import { dayLabel, employerLabel, h, quotes, timeLabel } from './view.js';

const $ = (id) => document.getElementById(id);
const preview = globalThis.SCOUT_PREVIEW ?? null;
const number = (value) => Number(value ?? 0).toLocaleString('en-US');
const jobs = (count) => `${number(count)} ${Number(count) === 1 ? 'job' : 'jobs'}`;

const STATE = {
  complete: ['complete', 'Fully scanned'],
  partial: ['partial', 'Partly scanned'],
  failed: ['failed', 'Scan failed'],
  blocked: ['blocked', 'Closed to scanners'],
  never: ['never', 'Not scanned yet'],
};

async function call(url, options = {}) {
  const response = await fetch(url, { ...options, headers: options.body ? { 'content-type': 'application/json' } : {} });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? 'The server did not answer'), { status: response.status });
  return body;
}

const row = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));

/** Says in words what the scan found, so "failed" can never be mistaken for "no jobs". */
function outcome(source) {
  const status = source.last_status ?? 'never';
  if (status === 'never') return 'This employer has not been scanned.';
  if (status === 'failed' || status === 'blocked') return 'The list could not be read, so this says nothing about whether they have jobs for you.';
  const matched = Number(source.matched);
  if (matched > 0) return `${jobs(matched)} in the feed.`;
  return status === 'complete' ? 'The whole list was read. No jobs match right now.' : 'No matches in the part that was read.';
}

function sourceLabel(source) {
  const [kind, scanned] = STATE[source.last_status ?? 'never'] ?? STATE.never;
  const word = source.trigger === 'capture' ? 'Partly copied by hand' : scanned;
  const unread = Number(source.details_failed) + Number(source.details_deferred);
  const took = source.started_at && source.finished_at ? Math.max(0, Date.parse(source.finished_at) - Date.parse(source.started_at)) : null;
  const read = Number(source.details_fetched) + Number(source.details_reused);
  // A row of zeros next to "could not be read" looks like an answer. It is not one.
  const blank = (source.last_status === 'failed' || source.last_status === 'blocked') && !Number(source.listed);
  return h('li', { class: 'job' },
    h('div', { class: 'job-top' }, h('span', { class: 'employer' }, employerLabel(source)), h('span', { class: `state ${kind}` }, word)),
    h('div', { class: 'job-body' },
      h('p', {}, outcome(source)),
      source.last_error ? h('p', { class: 'notice' }, source.last_error) : null,
      h('dl', { class: 'facts' },
        blank ? null : row('Listed', source.reported_total === null || source.reported_total === undefined ? 'Total not given' : jobs(source.reported_total)),
        blank ? null : row('Read', `${number(read)} in full${unread > 0 ? `, ${number(unread)} still to read` : ''}`),
        blank ? null : row(preview ? 'Unclear' : 'Review', number(source.in_review) === '0' ? (preview ? 'None' : 'None waiting') : `${jobs(source.in_review)}${preview ? '' : ' waiting for you'}`),
        row(source.trigger === 'capture' ? 'Copied' : 'Last try', source.last_attempt_at ? timeLabel(source.last_attempt_at) : 'Never'),
      ),
      h('details', {},
        h('summary', {}, 'Scan details'),
        h('dl', { class: 'facts long' },
          blank ? null : row('Seen in list', jobs(source.listed)),
          blank ? null : row('Skipped', `${number(source.skipped_old)} too old, ${number(source.skipped_non_us)} outside the U.S.`),
          blank ? null : row('Unchanged', `${jobs(source.details_reused)} not opened again`),
          blank ? null : row('New', jobs(source.new_postings)),
          blank ? null : row('Closed', jobs(source.closed_postings)),
          source.last_success_at ? row('Last success', timeLabel(source.last_success_at)) : null,
          took !== null && source.trigger !== 'capture' ? row('Took', took < 90_000 ? `${Math.round(took / 1000)} seconds` : `${Math.round(took / 60_000)} minutes`) : null,
          row('How', source.method),
          source.coverage_note ? row('Notes', source.coverage_note) : null,
        ),
      ),
      h('div', { class: 'row-actions' },
        h('a', { href: source.careers_url, target: '_blank', rel: 'noopener noreferrer' }, `${source.brand ?? source.employer} careers site`),
        preview ? null : h('button', { type: 'button', class: 'plain', onclick: () => scan([source.id]) }, 'Scan this employer'),
      ),
    ),
  );
}

const GROUPS = [
  ['Could not be read', ['failed', 'blocked']],
  ['Partly read', ['partial']],
  ['Fully read', ['complete']],
  ['Likely jobs checked, full list still to come', ['started']],
  ['Not scanned yet', ['never']],
];
const stateOf = (source) => source.last_status ?? (source.first_look ? 'started' : 'never');
/** Short lists of problems start open. Long ones start closed, so what needs a decision stays near the top. */
const PROBLEMS = ['Could not be read', 'Partly read'];
const FEW = 5;
/** A choice made by hand survives the page updating itself. */
const opened = {};

/** Employers without a scan, or with a closed door, have nothing to report, so they are only named, by kind of employer. */
function namesByIndustry(sources) {
  const kinds = new Map();
  for (const source of sources) {
    const kind = source.industry ?? 'Other';
    if (!kinds.has(kind)) kinds.set(kind, new Map());
    if (!kinds.get(kind).has(source.employer)) kinds.get(kind).set(source.employer, source);
  }
  return h('dl', { class: 'facts long names' }, [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, employers]) =>
    h('div', {}, h('dt', {}, kind), h('dd', {}, h('ul', {}, [...employers.values()].map((source) => h('li', {}, h('a', { href: source.careers_url, target: '_blank', rel: 'noopener noreferrer' }, source.employer))))))));
}

/** An employer with several career sites has one place on this page. If one site could be read and another not, it is partly read. */
function placeOf(sources) {
  const place = new Map();
  for (const source of sources) place.set(source.employer, [...(place.get(source.employer) ?? []), stateOf(source)]);
  for (const [employer, states] of place) {
    const [failed, others] = [states.filter((state) => state === 'failed' || state === 'blocked'), states.filter((state) => state !== 'failed' && state !== 'blocked')];
    const most = ['partial', 'started', 'complete', 'never'].find((state) => others.includes(state));
    place.set(employer, others.length === 0 ? failed[0] : failed.length > 0 && most === 'complete' ? 'partial' : most);
  }
  return place;
}

function sourceGroups(sources) {
  const place = placeOf(sources);
  return GROUPS.map(([name, states]) => {
    const mine = sources.filter((source) => states.includes(place.get(source.employer)));
    if (mine.length === 0) return null;
    const closed = mine.filter((source) => source.last_status === 'blocked');
    const waiting = states.includes('never') || states.includes('started');
    const byName = waiting ? mine : name === 'Could not be read' && closed.length > FEW ? closed : [];
    const cards = mine.filter((source) => !byName.includes(source));
    const box = h('details', { class: 'group', open: opened[name] ?? (PROBLEMS.includes(name) && mine.length <= FEW) },
      h('summary', {}, `${name} (${new Set(mine.map((source) => source.employer)).size})`),
      byName.length > 0 && !waiting ? h('p', { class: 'hint' }, 'These sites ask visitors to prove they are human, or close their job list to programs. The app leaves them alone. They may still have jobs for you, so open a name to look there yourself.') : null,
      byName.length > 0 ? namesByIndustry(byName) : null,
      cards.length > 0 ? h('ul', { class: 'jobs' }, cards.map(sourceLabel)) : null);
    box.firstChild.addEventListener('click', () => { opened[name] = !box.open; });
    return box;
  }).filter(Boolean);
}

function reviewLabel(item) {
  const { result } = item;
  const degree = h('select', {}, ['Required', 'Accepted', 'Preferred', 'Unspecified'].map((value) => h('option', { value, selected: value === result.degree.status }, value === 'Unspecified' ? 'Not named' : value)));
  const boxes = [['pharmacist', 'Pharmacist jobs'], ['hidden', 'Hidden PharmD'], ['eligible', 'PharmD eligible']].map(([value, name]) => {
    const input = h('input', { type: 'checkbox', value, checked: result.views.includes(value) });
    return [input, h('label', { class: 'switch' }, input, name)];
  });
  const decide = async (body) => {
    try {
      await call(`/api/owner/review/${item.id}`, { method: 'POST', body: JSON.stringify(body) });
      $('review-note').hidden = false;
      $('review-note').textContent = body.outcome === 'approve' ? `“${item.title}” appears in the job list once its link has been checked.` : `“${item.title}” stays out of the job list.`;
      await refresh();
    } catch (error) {
      $('status-note').textContent = error.message;
    }
  };
  return h('li', { class: 'job' },
    h('div', { class: 'job-top' }, h('span', { class: 'employer' }, item.employer), h('span', { class: 'posted' }, item.posted_on ? `Posted ${dayLabel(item.posted_on)}` : 'Date not stated')),
    h('div', { class: 'job-body' },
      h('h3', { class: 'job-title' }, h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, item.title)),
      h('p', { class: 'hint' }, `Requisition ${item.requisition_id ?? 'not stated'}`),
      h('p', { class: 'miss' }, result.reasons.join('. ')),
      quotes([...result.evidence.qualification.slice(0, 2), ...result.evidence.remote.slice(0, 3)], (entry) => entry.proves ?? ''),
      preview ? null : h('div', {},
        h('label', { class: 'field' }, h('span', {}, 'PharmD is'), degree),
        h('fieldset', { class: 'checks' }, h('legend', {}, 'Show under'), boxes.map(([, label]) => label)),
        h('div', { class: 'row-actions' },
          h('button', { type: 'button', class: 'solid', onclick: () => decide({ outcome: 'approve', degree: degree.value, views: boxes.filter(([input]) => input.checked).map(([input]) => input.value) }) }, 'Show this job'),
          h('button', { type: 'button', class: 'plain', onclick: () => decide({ outcome: 'reject' }) }, 'Leave it out'),
        ),
      ),
    ),
  );
}

const linkLabel = (item) => h('li', { class: 'job' }, h('div', { class: 'job-body' },
  h('h3', { class: 'job-title' }, h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, item.title)),
  h('p', {}, `${item.employer}. ${item.note}`), h('p', { class: 'hint' }, `Checked ${timeLabel(item.checked_at)}. ${item.state === 'retry' ? 'Hidden for now and will be tried again.' : 'Left out of the feed.'}`)));

const nothing = (text) => h('li', { class: 'empty' }, text);
let timer;

function render(data) {
  $('owner').hidden = false;
  $('sign-in').hidden = true;
  const { running, finishedAt, cutOffAt, byHand } = data.scan;
  const when = byHand ? `These jobs were copied by hand ${timeLabel(finishedAt)}. The app has not scanned by itself since.` : `Last scan finished ${timeLabel(finishedAt)}.`;
  $('status-note').textContent = running ? 'A scan is running. This page updates by itself.' : cutOffAt ? `Last updated ${timeLabel(cutOffAt)}. The rest of the lists is still being read.` : finishedAt ? `${when} ${data.aiReview ? 'AI review is on.' : 'AI review is off, so unclear jobs wait for you.'}` : 'No scan has finished yet.';
  $('scan-all').disabled = running;
  $('sources').replaceChildren(...sourceGroups(data.sources.filter((source) => source.enabled)));
  $('review').replaceChildren(...(data.review.length > 0 ? data.review.map(reviewLabel) : [nothing('Nothing is waiting.')]));
  $('links').replaceChildren(...(data.linkProblems.length > 0 ? data.linkProblems.map(linkLabel) : [nothing('Every link in the feed passed its last check.')]));
  clearTimeout(timer);
  if (running) timer = setTimeout(refresh, 5000);
}

async function refresh() {
  if (preview) return render(preview.status);
  try {
    render(await call('/api/owner/status'));
  } catch (error) {
    if (error.status !== 401) return void ($('status-note').textContent = `${error.message}. Reload to try again.`);
    $('owner').hidden = true;
    $('sign-in').hidden = false;
    $('status-note').textContent = 'This page is private.';
  }
}

async function scan(sourceIds) {
  try {
    await call('/api/owner/scan', { method: 'POST', body: JSON.stringify({ sourceIds }) });
    $('status-note').textContent = 'Scan started.';
    setTimeout(refresh, 1200);
  } catch (error) {
    $('status-note').textContent = error.message;
  }
}

if (preview) {
  for (const id of ['scan-all', 'registry-box']) $(id).hidden = true;
} else {
  $('scan-all').addEventListener('click', () => scan());
  $('sign-in').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await call('/api/owner/sign-in', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
      $('password').value = '';
      await refresh();
    } catch (error) {
      $('status-note').textContent = error.message;
    }
  });
  $('registry-box').addEventListener('toggle', async () => {
    if ($('registry-box').open && !$('registry').value) $('registry').value = JSON.stringify(await call('/api/owner/registry'), null, 2);
  });
  $('registry-save').addEventListener('click', async () => {
    try {
      const next = JSON.parse($('registry').value);
      await call('/api/owner/registry', { method: 'PUT', body: JSON.stringify(next) });
      $('registry-note').textContent = 'Saved. New employers are read in the next scan.';
      await refresh();
    } catch (error) {
      $('registry-note').textContent = error instanceof SyntaxError ? `The text is not valid JSON: ${error.message}` : error.message;
    }
  });
}
refresh();
