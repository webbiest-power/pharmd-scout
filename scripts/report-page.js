// The report page: what was checked, what came out, and what the results do not prove. The numbers come from the audit files.
{
  const { h } = view;
  const { report, jobs, meta, today } = globalThis.SCOUT_PREVIEW;
  const { trust, recall, key, firstTry, tests } = report;
  const section = (title, ...children) => h('section', { class: 'sheet' }, h('h2', { class: 'test-title' }, title), ...children);
  const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  const link = (url, text) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
  const within = (days) => filter.summarize(jobs.filter((job) => job.postedOn && filter.ageInDays(job.postedOn, today) <= days));
  const byDegree = ({ missedByDegree: d }) => [d.Required && `${d.Required} required`, d.Accepted && `${d.Accepted} accepted`, d.Preferred && `${d.Preferred} preferred`, d.Unspecified && `${d.Unspecified} not named`].filter(Boolean).join(', ');
  const missed = (sum) => `${sum.missedByTitleSearch} of ${sum.total}${sum.missedByTitleSearch > 0 ? `. PharmD ${byDegree(sum)}` : ''}`;
  const [week, month] = [within(7), within(30)];
  const { failed, partial } = meta.lastScan;
  const all = trust.passed === trust.sampled;

  document.getElementById('report').append(
    h('section', { class: 'summary' },
      h('h1', {}, 'What was checked, and what was not'),
      h('p', {}, `Claude checked the live list on ${view.dayLabel(trust.checkedAt.slice(0, 10))}, 2026. These are small samples. They do not promise the same result for every job.`)),

    section('Can you trust the jobs shown?',
      h('p', { class: `verdict${all ? '' : ' open'}` }, `${trust.passed} of ${trust.sampled} passed`),
      h('p', {}, trust.note),
      h('details', {}, h('summary', {}, 'The jobs that were checked'),
        h('ul', { class: 'checklist' }, trust.rows.map((row) => h('li', {}, link(row.url, row.title), h('p', {}, `${row.employer}. ${row.saw}`)))))),

    section('What did it miss?',
      h('p', { class: `verdict${recall.after.found === recall.after.eligible ? '' : ' open'}` }, `${recall.after.found} of ${recall.after.eligible} found`),
      h('p', {}, recall.note),
      recall.later && h('p', {}, recall.later),
      h('dl', { class: 'facts long' },
        fact('Jobs read', `${key.jobs.length}, every job both employers posted that day`),
        fact('Before fixes', `${recall.before.found} of ${recall.before.eligible} found`),
        fact('After fixes', `${recall.after.found} of ${recall.after.eligible} found, ${recall.after.foundHiddenTitle} of ${recall.after.eligibleHiddenTitle} for titles without “pharmacist”`))),

    section('What does a title search miss?',
      h('p', { class: 'verdict' }, `${week.missedByTitleSearch} of ${week.total} jobs from the last 7 days`),
      h('dl', { class: 'facts long' }, fact('Last 7 days', missed(week)), fact('Last 30 days', missed(month)))),

    section('First tries on new postings',
      h('p', { class: 'verdict open' }, `${firstTry.matchesShown} of ${firstTry.matchesExpected} matches shown`),
      h('p', {}, `Before the live search, Claude read ${firstTry.read} postings in full and wrote down the right answer for each. Then the app judged them. The mistakes were fixed, and all ${firstTry.read} now come out right. Expect some mistakes on wording it has never seen.`)),

    section('Automated tests',
      h('p', { class: 'verdict' }, `${tests.passed} of ${tests.total} pass`),
      h('p', {}, 'They cover how jobs are judged, dates, duplicates, closed pages and repeat searches. They use made-up jobs that never reach this list.')),

    section('Still open',
      h('ul', { class: 'plain-list' },
        failed.length > 0 && h('li', {}, `${failed.length} of ${meta.employers.length} employers cannot be read by this free version. They are listed under Sources, with links.`),
        partial.length > 0 && h('li', {}, `${partial.length} employers are only partly read so far. The search goes on by itself.`),
        h('li', {}, 'AI can help with unclear wording, but that part has never been run. It needs your own API key. Until then, unclear jobs are listed under Sources.'),
        h('li', {}, 'The version for a paid server is written, but it has not been put on one.'))),

    section('Monthly cost',
      h('dl', { class: 'facts long' },
        fact('This page', '$0'),
        fact('Paid server, 5 employers', 'About $7.35. Server $7, storage $0.25, AI $0.10'),
        fact('Paid server, 100 employers', 'About $28. Server $25, storage $1.25, AI $2')),
      h('p', {}, 'Based on Render and Claude prices from December 27, 2026, with light personal use and 300 or 6,000 unclear jobs a month read by AI.')),
  );
}
