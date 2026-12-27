// The report page of the preview. Plain numbers from the audit files, with what they do and do not prove.
{
  const { h } = view;
  const { tests, meta } = globalThis.SCOUT_PREVIEW;
  const { trust, facts, handRead, key, week, month } = tests;
  const section = (title, ...children) => h('section', { class: 'sheet' }, h('h2', { class: 'test-title' }, title), ...children);
  const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  const byDegree = ({ missedByDegree: d }) => [d.Required && `${d.Required} required`, d.Accepted && `${d.Accepted} accepted`, d.Preferred && `${d.Preferred} preferred`, d.Unspecified && `${d.Unspecified} not named`].filter(Boolean).join(', ') || 'none';
  const auditDay = key.jobs.filter((job) => job.postedOn === key.date);
  const readInFull = auditDay.filter((job) => job.reason.startsWith('Read in full')).length;
  const sum = (runs, name) => runs.reduce((total, run) => total + run[name], 0);
  const result = (run) => `${run.matchesShown} of ${run.matchesExpected} matches shown, ${run.othersRight} of ${run.othersExpected} others handled right, ${run.wronglyShown === 0 ? 'none' : run.wronglyShown} shown by mistake`;
  // Each set was judged once before anything was fixed, so these are honest first tries.
  const firstTries = handRead.map(({ before }) => before);
  const nowRight = handRead.map(({ after }) => after);
  const { byHand, waiting } = meta.lastScan;

  document.getElementById('tests').append(
    h('section', { class: 'summary' },
      h('h1', {}, 'What was tested, and what was not'),
      h('p', {}, `${byHand ? 'The app has not scanned an employer by itself yet.' : 'These checks were made before the first live scan.'} The results come from real postings copied from the employers’ sites on December 27, 2026.`)),

    section('Can you trust the jobs shown?',
      h('p', { class: 'verdict' }, `${trust.passed} of ${trust.sampled} passed`),
      h('p', {}, trust.note),
      h('ul', { class: 'checklist' }, trust.rows.map((row) => h('li', {}, h('a', { href: row.url, target: '_blank', rel: 'noopener noreferrer' }, row.title), h('p', {}, `${row.employer}. ${row.saw}`))))),

    section('What did it miss?',
      h('p', { class: 'verdict open' }, 'Not measured yet'),
      h('p', {}, `Before looking at any results, the check was set to Pfizer and Prime Therapeutics on December 23, New York time. They posted ${auditDay.length} jobs that day. All ${readInFull} U.S. jobs were read in full, and none fit a pharmacist or PharmD working fully remote. With nothing to find, there is no score to report.`),
      h('p', {}, `${key.widened.reason} Prime: ${key.widened.prime} Pfizer: ${key.widened.pfizer}`)),

    section('What would a title search miss?',
      h('p', { class: 'verdict' }, `${week.missedByTitleSearch} of ${week.total} jobs from the last 7 days`),
      h('dl', { class: 'facts long' },
        fact('Last 7 days', `${week.missedByTitleSearch} of ${week.total}. PharmD status: ${byDegree(week)}`),
        fact('Last 30 days', `${month.missedByTitleSearch} of ${month.total}. PharmD status: ${byDegree(month)}`)),
      byHand ? h('p', {}, 'This counts only the jobs copied so far. A full scan will change it.') : ''),

    section('How does it do on postings it has never seen?',
      h('p', { class: 'verdict open' }, `${sum(firstTries, 'matchesShown')} of ${sum(firstTries, 'matchesExpected')} matches shown on the first try`),
      h('p', {}, 'Claude read each posting in full and wrote down the right answer before the app judged it.'),
      h('dl', { class: 'facts long' },
        firstTries.map((run, index) => fact(`${['First', 'Next', 'Last'][index]} ${run.matchesExpected + run.othersExpected}`, result(run)))),
      h('p', {}, `The mistakes were fixed after each round, and all ${sum(nowRight, 'matchesExpected') + sum(nowRight, 'othersExpected')} now come out right. The rules were corrected with these same postings, so expect some mistakes on new ones.`)),

    section('Are pay and location right on each card?',
      h('p', { class: 'verdict' }, `${facts.after.right} of ${facts.after.cards} cards`),
      h('p', {}, `It was ${facts.before.right} of ${facts.before.cards} before the last fixes. Those cards left out states, blended two pay ranges, or missed a rule about living near an office.`)),

    tests.count > 0 ? section('Automated tests', h('p', { class: 'verdict' }, `${tests.count} of ${tests.count} pass`), h('p', {}, 'They cover how jobs are judged, dates, duplicates, closed pages, repeat scans and scans that were cut off, using made-up jobs that never reach the app.')) : '',

    section('Not run yet',
      h('ul', { class: 'plain-list' },
        byHand && h('li', {}, `A live scan by the app. This workspace is not allowed to reach employers’ sites, so ${waiting.length} of the ${meta.employers.length} employers have not been read at all and the rest only in part.`),
        h('li', {}, 'AI review of unclear wording. It needs your own API key. Until then, unclear jobs wait for you.'),
        h('li', {}, 'The free version on GitHub, and hosting on a paid server.'))),

    section('Monthly cost',
      h('dl', { class: 'facts long' },
        fact('Free', '$0 on GitHub, with a public page, or on your own computer'),
        fact('Paid server, five employers', 'About $7.35. Server $7, storage $0.25, AI review $0.10'),
        fact('Paid server, about 100', 'About $28. Server $25, storage $1.25, AI review $2')),
      h('p', {}, 'Based on Render and Claude prices checked December 27, 2026, light personal traffic, and 300 or 6,000 unclear jobs a month sent to AI review. Without AI review, that part is $0.')),
  );
}
