-- PharmD Scout database (SQLite). Times are UTC ISO strings. Dates are YYYY-MM-DD.

CREATE TABLE IF NOT EXISTS employers (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  industry  TEXT,
  brands    TEXT NOT NULL DEFAULT '[]'      -- JSON list. Brands roll up to one parent.
);

CREATE TABLE IF NOT EXISTS sources (
  id              TEXT PRIMARY KEY,
  employer_id     TEXT NOT NULL REFERENCES employers(id),
  connector       TEXT NOT NULL,
  careers_url     TEXT NOT NULL,
  method          TEXT NOT NULL,            -- plain description of how listings are collected
  config          TEXT NOT NULL,            -- JSON, copied from config/employers.json
  enabled         INTEGER NOT NULL DEFAULT 1,
  first_scan_at   TEXT,                     -- first scan that returned listings
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_status     TEXT,                     -- complete | partial | failed | blocked
  last_error      TEXT
);

CREATE TABLE IF NOT EXISTS scans (
  id          INTEGER PRIMARY KEY,
  trigger     TEXT NOT NULL,                -- schedule | manual | cli | capture
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  status      TEXT NOT NULL DEFAULT 'running'
);

-- One row per employer source per scan. This is what separates "failed" from "zero matches".
CREATE TABLE IF NOT EXISTS source_scans (
  id               INTEGER PRIMARY KEY,
  scan_id          INTEGER NOT NULL REFERENCES scans(id),
  source_id        TEXT NOT NULL REFERENCES sources(id),
  started_at       TEXT NOT NULL,
  finished_at      TEXT,
  status           TEXT NOT NULL DEFAULT 'running',
  reported_total   INTEGER,                 -- total the employer's site claims
  listed           INTEGER NOT NULL DEFAULT 0,
  skipped_old      INTEGER NOT NULL DEFAULT 0,
  skipped_non_us   INTEGER NOT NULL DEFAULT 0,
  details_fetched  INTEGER NOT NULL DEFAULT 0,
  details_reused   INTEGER NOT NULL DEFAULT 0,
  details_failed   INTEGER NOT NULL DEFAULT 0,
  details_deferred INTEGER NOT NULL DEFAULT 0,
  matched          INTEGER NOT NULL DEFAULT 0,
  in_review        INTEGER NOT NULL DEFAULT 0,
  new_postings     INTEGER NOT NULL DEFAULT 0,
  closed_postings  INTEGER NOT NULL DEFAULT 0,
  link_retries     INTEGER NOT NULL DEFAULT 0,
  requests         INTEGER NOT NULL DEFAULT 0,
  coverage_note    TEXT,
  error            TEXT
);
CREATE INDEX IF NOT EXISTS source_scans_by_source ON source_scans(source_id, id DESC);

-- Every job the employer listed, including ones not opened, with the reason.
CREATE TABLE IF NOT EXISTS listings (
  source_id     TEXT NOT NULL REFERENCES sources(id),
  key           TEXT NOT NULL,
  url           TEXT NOT NULL,
  title         TEXT NOT NULL,
  location_text TEXT NOT NULL DEFAULT '',
  signature     TEXT NOT NULL,
  disposition   TEXT NOT NULL,              -- read | old | non_us | deferred | failed
  posting_id    INTEGER REFERENCES postings(id),
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  last_scan_id  INTEGER NOT NULL,
  PRIMARY KEY (source_id, key)
);

CREATE TABLE IF NOT EXISTS postings (
  id               INTEGER PRIMARY KEY,
  employer_id      TEXT NOT NULL REFERENCES employers(id),
  source_id        TEXT NOT NULL REFERENCES sources(id),
  dedupe_key       TEXT NOT NULL UNIQUE,    -- employer + requisition ID, else employer + canonical URL
  requisition_id   TEXT,
  title            TEXT NOT NULL,
  url              TEXT NOT NULL,           -- the employer's own posting page
  locations        TEXT NOT NULL DEFAULT '[]',
  countries        TEXT NOT NULL DEFAULT '[]',
  work_type_label  TEXT,
  employment_label TEXT,
  description      TEXT NOT NULL,           -- plain text, one block per line
  content_hash     TEXT NOT NULL,
  posted_on        TEXT,                    -- employer's original date. Never moves later.
  posted_basis     TEXT NOT NULL,           -- date | datetime | relative | none
  latest_posted_on TEXT,                    -- set when the employer later shows a newer date
  closes_on        TEXT,
  first_seen_at    TEXT NOT NULL,
  last_seen_at     TEXT NOT NULL,
  last_fetched_at  TEXT NOT NULL,
  last_verified_at TEXT,
  initial_import   INTEGER NOT NULL DEFAULT 0,
  link_state       TEXT NOT NULL DEFAULT 'unchecked', -- open | closed | mismatch | retry | unchecked
  closed_at        TEXT
);
CREATE INDEX IF NOT EXISTS postings_by_date ON postings(posted_on);
CREATE INDEX IF NOT EXISTS postings_by_source ON postings(source_id, last_seen_at);

-- Location copies of one requisition are merged into the posting above and kept here.
CREATE TABLE IF NOT EXISTS posting_variants (
  posting_id    INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  url           TEXT NOT NULL,
  locations     TEXT NOT NULL DEFAULT '[]',
  last_seen_at  TEXT NOT NULL,
  PRIMARY KEY (posting_id, url)
);

CREATE TABLE IF NOT EXISTS classifications (
  posting_id    INTEGER PRIMARY KEY REFERENCES postings(id) ON DELETE CASCADE,
  content_hash  TEXT NOT NULL,
  version       TEXT NOT NULL,
  decision      TEXT NOT NULL,              -- publish | review | exclude
  views         TEXT NOT NULL,              -- JSON list: pharmacist | hidden | eligible
  degree_status TEXT NOT NULL,              -- Required | Accepted | Preferred | Unspecified
  decided_by    TEXT NOT NULL,              -- rules | ai:<model> | reviewer
  result        TEXT NOT NULL,              -- full JSON with evidence
  classified_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS classifications_by_decision ON classifications(decision);

CREATE TABLE IF NOT EXISTS reviews (
  posting_id   INTEGER PRIMARY KEY REFERENCES postings(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,               -- a changed posting needs a new review
  outcome      TEXT NOT NULL,               -- approve | reject
  overrides    TEXT NOT NULL DEFAULT '{}',
  reviewer     TEXT NOT NULL,
  note         TEXT,
  reviewed_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS link_checks (
  id          INTEGER PRIMARY KEY,
  posting_id  INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  scan_id     INTEGER,
  checked_at  TEXT NOT NULL,
  url         TEXT NOT NULL,
  final_url   TEXT,
  http_status INTEGER,
  state       TEXT NOT NULL,
  note        TEXT
);
CREATE INDEX IF NOT EXISTS link_checks_by_posting ON link_checks(posting_id, id DESC);

CREATE TABLE IF NOT EXISTS ai_cache (
  key        TEXT PRIMARY KEY,
  model      TEXT NOT NULL,
  response   TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
