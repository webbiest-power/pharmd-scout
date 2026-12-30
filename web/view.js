// Builds job labels and plain-language wording. Used by the job list and by the status page.
// Employer text only ever becomes text nodes, never markup.

export const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

const ICONS = {
  travel: 'M4 16v-4l2-5h12l2 5v4M4 12h16M7 16v2M17 16v2M7.500 14h.01M16.500 14h.01',
  hours: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  home: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6',
  office: 'M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3',
  license: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h4',
  deadline: 'M5 5h14v16H5zM5 10h14M9 3v4M15 3v4',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export const listOf = (items, word) => (items.length < 2 ? items.join('') : items.length === 2 ? items.join(` ${word} `) : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`);
export const stateNames = (codes, word = 'or') => listOf(codes.map((code) => STATES[code] ?? code), word);
/** Long lists are counted on the card and spelled out in the details. */
const SHORT_LIST = 6;
const statesOrCount = (codes, word, counted) => (codes.length > SHORT_LIST ? counted(codes.length) : stateNames(codes, word));

export const dayLabel = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const timeLabel = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Not yet');
/** "6:24 PM" today, "Dec 26, 6:24 PM" on another day. */
export const shortTime = (iso, now = new Date()) => {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
};
const daysApart = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
export const ago = (date, today) => {
  const days = daysApart(date, today);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

const money = (value) => `$${value.toLocaleString('en-US', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const payLabel = (pay) => (pay ? `${pay.min === pay.max ? money(pay.min) : `${money(pay.min)} to ${money(pay.max)}`} ${pay.unit === 'hour' ? 'an hour' : 'a year'}` : null);

export function degreeLabel(degree) {
  if (degree.status === 'Unspecified') return null;
  if (degree.status === 'Accepted') return degree.alsoPreferred ? 'Accepted, and preferred' : 'Accepted with other degrees';
  return degree.status;
}

export function licenseLabel(license) {
  if (license.status === 'Not stated') return null;
  if (license.status === 'Not required') return 'Not required';
  const where = { 'listed states': statesOrCount(license.states, 'or', (count) => `one of ${count} listed states`), 'any state': 'any U.S. state', 'state of residence': 'the state you live in' }[license.scope];
  const place = where ? where[0].toUpperCase() + where.slice(1) : 'State not stated';
  if (license.status === 'Preferred') return where ? `${place}, preferred` : 'Preferred';
  if (license.status === 'Accepted') return where ? `${place}, one of several accepted` : 'One of several accepted';
  const both = license.alsoResidence ? ', and the state you live in' : '';
  return `${place}${both}${license.timing === 'after hire' ? ', after you start' : license.timing === 'at hire' ? ', at hire' : ''}`;
}

export function placeLabel(remote) {
  const except = remote.excludedStates.length > 0 ? `, except ${stateNames(remote.excludedStates, 'and')}` : '';
  if (remote.scope === 'nationwide') return `Anywhere in the U.S.${except ? except.replace(/^,/, '') : ''}`;
  if (remote.scope === 'listed states') {
    return remote.scopeBasis === 'label'
      ? `${statesOrCount(remote.states, 'and', (count) => `${count} states`)} listed, ${remote.states.length > SHORT_LIST ? 'others' : 'other states'} not stated`
      : `${statesOrCount(remote.states, 'or', (count) => `${count} listed states`)} only`;
  }
  if (remote.scope === 'near an office') return `Near a listed office${remote.states.length > 0 ? ` in ${stateNames(remote.states)}` : ''}`;
  return `Remote, states not stated${except}`;
}

const hoursLabel = ({ zones, preferred, atFirst }) =>
  `${zones.length >= 4 ? 'Hours follow your time zone' : zones.length > 0 ? `${listOf(zones, 'or')} time ${preferred ? 'preferred' : 'hours'}` : preferred ? 'Preferred working hours' : 'Set working hours'}${atFirst ? ' at first' : ''}`;

/** Restrictions worth a warning before someone spends time on the posting. */
export function stickersFor(job, today) {
  const stickers = [];
  const add = (name, text, kind = '') => stickers.push(h('li', { class: `sticker ${kind}` }, icon(name), text));
  const daysLeft = job.closesOn ? daysApart(today, job.closesOn) : null;
  if (daysLeft !== null && daysLeft >= 0 && daysLeft <= 7) add('deadline', `Apply by ${dayLabel(job.closesOn)}`, 'deadline');
  if (job.travel && job.travel.maxPercent !== 0) add('travel', job.travel.maxPercent ? `Travel up to ${job.travel.maxPercent}%` : 'Some travel');
  if (job.hours.length > 0) add('hours', hoursLabel(job.hours[0]));
  if (job.license.anotherLater) add('license', 'Another license needed later');
  if (job.remote.scope === 'near an office') add('home', 'Must live near a listed office');
  if (job.remote.officeIfNearby) add('office', 'Office rules if you live nearby');
  if (job.remote.onsiteAtTimes) add('office', 'On-site at times');
  return stickers;
}

/** A job that is open in every state can carry 50 labels. The first few show how the employer writes them. */
const placesLabel = (places) => (places.length > SHORT_LIST ? `${places.slice(0, 4).join('; ')} and ${places.length - 4} more` : places.join('; '));

const row = (name, value, missing = 'Not stated') => h('div', {}, h('dt', {}, name), h('dd', { class: value ? null : 'unknown' }, value ?? missing));

const SOURCE = { title: 'From the job title', 'location label': 'From the location label', 'work type field': 'From the work type field', description: '' };
const quote = (item, proves) => {
  const text = `${item.cutBefore ? '… ' : ''}${item.text}${item.cutAfter ? ' …' : ''}`;
  const note = [proves, SOURCE[item.from]].filter(Boolean).join('. ');
  return h('li', {}, h('blockquote', {}, `“${text}”`), note ? h('p', {}, note) : null);
};
export const quotes = (items, provesOf) => h('ul', { class: 'quotes' }, items.map((item) => quote(item, provesOf(item))));

const decidedBy = (value) => (value === 'rules' ? 'The app’s rules' : value.startsWith('ai:') ? 'AI, using the sentences above' : 'A person');

function proof(job, today) {
  const placeNote = {
    nationwide: job.remote.scopeBasis === 'label' ? 'The location label covers the whole U.S. The text does not list states.' : null,
    'listed states': job.remote.scopeBasis === 'label' ? `Only the location ${job.remote.states.length > 1 ? 'labels name' : 'label names'} ${stateNames(job.remote.states, 'and')}. The text does not say whether other states are open.` : null,
    'near an office': 'The work is done from home, but the employer only considers people who live within commuting distance of a listed location.',
    'not stated': 'The employer does not say which states you can live in.',
  }[job.remote.scope];
  return [
    h('h3', {}, 'Why it qualifies'),
    h('p', {}, job.why),
    h('h3', {}, 'What the employer says you need'),
    quotes(job.evidence.qualification, (item) => item.proves),
    h('h3', {}, 'What shows it is remote'),
    quotes(job.evidence.remote, () => ''),
    placeNote ? h('p', { class: 'hint' }, placeNote) : null,
    h('h3', {}, 'Details'),
    h('dl', { class: 'facts long' },
      row('Experience', job.experience.length > 0 ? h('ul', {}, job.experience.map((text) => h('li', {}, text))) : null),
      row('Job type', job.employment.join(', ')),
      row('Travel', job.travel ? (job.travel.maxPercent === 0 ? 'None' : job.travel.text) : null),
      row('Hours', job.hours.length > 0 ? job.hours.map((hours) => h('p', {}, `${hoursLabel(hours)}: “${hours.text}”`)) : null),
      job.remote.residency ? row('Where you live', `“${job.remote.residency}”`) : null,
      job.license.states.length > SHORT_LIST ? row('License states', stateNames(job.license.states)) : null,
      row('Office rules', job.remote.officeIfNearby, 'None found'),
      row('On-site visits', job.remote.onsiteAtTimes, 'None found'),
      row('Location label', placesLabel(job.locations) || null),
      row('Last day to apply', job.closesOn ? `${dayLabel(job.closesOn)}${job.closesEstimated ? ', the employer’s estimate' : ''}` : null),
      row('Employer’s date', job.postedOn ? `${dayLabel(job.postedOn)}, ${ago(job.postedOn, today)}${job.refreshedOn ? `. Refreshed by the employer ${dayLabel(job.refreshedOn)}` : ''}` : null),
      row('First seen here', `${timeLabel(job.firstSeenAt)}${job.initialImport ? ', in the first import' : ''}`),
      row('Link checked', timeLabel(job.lastVerifiedAt)),
      row('Requisition', job.requisitionId),
      row('Decided by', decidedBy(job.decidedBy)),
    ),
  ];
}

/** "CenterWell, part of Humana" when one part of a company hires under its own name. */
export const employerLabel = ({ employer, brand }) => (brand ? `${brand}, part of ${employer}` : employer);

/** One job as a label. Details are built only when someone opens them. */
export function jobLabel(job, today, open = false) {
  const id = `job-${job.id}`;
  const panel = h('div', { class: 'proof', id: `${id}-proof`, hidden: true });
  const toggle = h('button', { type: 'button', class: 'more', 'aria-expanded': 'false', 'aria-controls': `${id}-proof` }, 'See the proof');
  const setOpen = (next) => {
    if (next && panel.childElementCount === 0) panel.append(...proof(job, today).filter(Boolean));
    panel.hidden = !next;
    toggle.setAttribute('aria-expanded', String(next));
    toggle.textContent = next ? 'Hide the proof' : 'See the proof';
  };
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  if (open) setOpen(true);
  const stickers = stickersFor(job, today);
  return h('li', { class: 'job', id },
    h('article', { 'aria-labelledby': `${id}-title` },
      h('div', { class: 'job-top' },
        h('span', { class: 'employer' }, employerLabel(job)),
        h('span', { class: 'posted' }, job.postedOn ? ['Posted ', h('time', { datetime: job.postedOn }, dayLabel(job.postedOn)), `, ${ago(job.postedOn, today)}`] : `No date given. First seen ${dayLabel(job.firstSeenAt.slice(0, 10))}`),
      ),
      h('div', { class: 'job-body' },
        h('h2', { id: `${id}-title` }, job.title),
        job.titleSaysPharmacist ? null : h('p', { class: 'miss' }, 'A title search misses this one'),
        h('dl', { class: 'facts' },
          row('PharmD', degreeLabel(job.degree), job.degree.unclear ? 'Mentioned, not clear if needed' : 'Not named'),
          row('License', licenseLabel(job.license), job.license.unclear ? 'Mentioned, not clear if needed' : 'Not stated'),
          row('Where', placeLabel(job.remote)),
          row('Pay', payLabel(job.pay)),
        ),
        stickers.length > 0 ? h('ul', { class: 'stickers', 'aria-label': 'Before you apply' }, stickers) : null,
        h('div', { class: 'actions' },
          h('a', { class: 'apply', href: job.url, target: '_blank', rel: 'noopener noreferrer' }, `Apply at ${job.brand ?? job.employer}`, h('span', { class: 'sr' }, ' (opens the employer’s site)')),
          toggle,
        ),
        panel,
      ),
    ),
  );
}
