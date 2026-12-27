import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data/scout.db', { readOnly: true });
for (const r of db.prepare(`SELECT s.source_id AS id, s.status, s.reported_total AS total, s.listed, s.skipped_old AS old, s.details_fetched AS got, s.details_failed AS bad, s.details_deferred AS later, s.matched, s.in_review AS review, s.link_retries AS links, s.requests, s.error, s.coverage_note AS note, x.connector FROM source_scans s JOIN sources x ON x.id = s.source_id ORDER BY x.connector, s.source_id`).all()) if (r.connector !== 'workday' || !/human|not tried/.test(r.error ?? '')) console.log('SRC', JSON.stringify(r).slice(0, 420)); 
console.log('WORKDAY', db.prepare(`SELECT s.status, substr(s.error, 1, 60) AS why, count(*) AS n, sum(s.requests) AS asked FROM source_scans s JOIN sources x ON x.id = s.source_id WHERE x.connector = 'workday' GROUP BY 1, 2`).all().map((r) => JSON.stringify(r)).join(' '));
for (const r of db.prepare(`SELECT p.*, c.decision, c.result FROM postings p JOIN classifications c ON c.posting_id = p.id`).all()) {
  const c = JSON.parse(r.result); if (c.decision === 'exclude') continue;
  console.log(`${c.decision === 'publish' ? 'YES' : '???'} ${r.employer_id} ${r.requisition_id} | ${r.title.slice(0, 80)} | ${r.posted_on} | ${r.link_state} | ${c.degree.status}/${c.license.status} ${c.remote.scope} ${c.remote.states.join(' ')} | ${r.work_type_label ?? '-'} | ${JSON.parse(r.locations).slice(0, 2).join(' ; ')} | ${c.reasons.join('. ').slice(0, 140)}`);
  if (/^(ascension|highmark|kaiser|danaher|cardinal|trinity|abbvie)$/.test(r.employer_id)) console.log('    LINES', r.description.split('\n').filter((l) => /\$\s?\d|salary|pay range|outside of New York|remote/i.test(l)).map((l) => l.slice(0, 260)).slice(0, 6).join(' // '));
}
