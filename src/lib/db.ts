import "server-only";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

/**
 * Local SQLite store. One file per install, so every user keeps their own data.
 * Tables carry profile_id so the same schema can move to a hosted multi-user database.
 */
const DB_PATH = process.env.JOBHUNT_DB ?? path.join(process.cwd(), "data", "jobhunt.db");

let db: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (!db) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    db = new DatabaseSync(DB_PATH);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    migrate(db);
  }
  return db;
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE profiles (
    id INTEGER PRIMARY KEY,
    data TEXT NOT NULL,              -- JSON, see Profile in profile.ts
    resume_filename TEXT,
    resume_mime TEXT,
    resume_blob BLOB,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Where jobs come from and how to query them (a LinkedIn search, a company board, a subreddit later).
  CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,              -- linkedin_search | linkedin_alert | ats_board | reddit | hn ...
    label TEXT NOT NULL,
    config TEXT NOT NULL,            -- JSON
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- A raw post as found on a source. Can be a formal job ad or an open-ended post.
  CREATE TABLE listings (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,            -- linkedin | manual | reddit | ...
    source_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'job',-- job | post
    url TEXT NOT NULL,
    title TEXT,
    company TEXT,
    location TEXT,
    posted_at TEXT,
    raw TEXT,                        -- JSON
    job_id INTEGER REFERENCES jobs(id),
    resolve_status TEXT NOT NULL DEFAULT 'pending', -- pending | resolved | not_found | easy_apply_only
    scam_score REAL,                 -- for open-ended posts, later
    fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (source, source_id)
  );

  -- The original posting on the company's own site or ATS. This is where we apply.
  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    ats TEXT NOT NULL,               -- greenhouse | lever | ashby | workable | smartrecruiters | workday | other
    ats_board TEXT,
    ats_job_id TEXT,
    company TEXT NOT NULL,
    title TEXT NOT NULL,
    location TEXT,
    remote INTEGER,
    salary TEXT,
    description TEXT,
    apply_url TEXT NOT NULL,
    posted_at TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (apply_url)
  );

  CREATE TABLE matches (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    score INTEGER NOT NULL,
    summary TEXT,
    reasons TEXT,                    -- JSON string[]
    gaps TEXT,                       -- JSON string[]
    dealbreakers TEXT,               -- JSON string[]
    dismissed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (job_id, profile_id)
  );

  CREATE TABLE applications (
    id INTEGER PRIMARY KEY,
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    channel TEXT NOT NULL DEFAULT 'ats_form', -- ats_form | email_poster | dm_poster (later)
    status TEXT NOT NULL DEFAULT 'drafted',   -- drafted | sent | viewed | interview | offer | rejected | ghosted | withdrawn
    draft TEXT,                      -- JSON: answers to the real form fields
    snapshot TEXT,                   -- JSON: exactly what was sent
    sent_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (profile_id, job_id)
  );

  CREATE TABLE application_events (
    id INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    note TEXT,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  -- Searches the app made itself from the profile; replaced whenever the profile changes.
  ALTER TABLE sources ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;

  -- One row per discovery run, so the Jobs page can show progress while it runs in the background.
  CREATE TABLE runs (
    id INTEGER PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'running', -- running | done | failed
    trigger TEXT NOT NULL,                  -- resume | daily | manual
    progress TEXT,                          -- JSON
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
  );
  `,
  `
  -- Older runs marked many offsite jobs as "Easy Apply only" because LinkedIn stopped showing the
  -- company link to logged-out visitors. Forget those so the next run checks them again.
  DELETE FROM listings WHERE source = 'linkedin' AND job_id IS NULL AND resolve_status IN ('easy_apply_only', 'not_found');
  `,
  `
  -- Career tracks: each profile row is one track. The app remembers which one is open.
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  ALTER TABLE sources ADD COLUMN profile_id INTEGER REFERENCES profiles(id) ON DELETE CASCADE;
  ALTER TABLE runs ADD COLUMN profile_id INTEGER;
  UPDATE sources SET profile_id = (SELECT MIN(id) FROM profiles) WHERE auto = 1;
  UPDATE runs SET profile_id = (SELECT MIN(id) FROM profiles);

  -- Where each company posts its jobs, so we look it up once.
  CREATE TABLE company_boards (
    key TEXT PRIMARY KEY,            -- normalised company name
    company TEXT NOT NULL,
    ats TEXT,                        -- null when no public board was found
    board TEXT,
    checked_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  -- Answers the person typed on application forms, reused when a later form asks the same question.
  CREATE TABLE saved_answers (
    key TEXT PRIMARY KEY,            -- normalised question text
    label TEXT NOT NULL,             -- the question as it was asked
    value TEXT NOT NULL,
    vals TEXT NOT NULL DEFAULT '[]', -- JSON string[] for checkbox groups
    uses INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  -- What the Send browser window is doing, so the app can tell you when it needs you.
  CREATE TABLE send_sessions (
    profile_id INTEGER NOT NULL,
    job_id INTEGER NOT NULL,
    state TEXT NOT NULL,             -- filling | waiting | checking | code | captcha | errors | needs_more | sent | closed | failed
    message TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '[]', -- JSON string[]: the specific problems the page shows
    log TEXT NOT NULL DEFAULT '[]',     -- JSON {at, text}[]
    shot BLOB,                       -- latest screenshot of the window (JPEG)
    active INTEGER NOT NULL DEFAULT 1,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (profile_id, job_id)
  );
  `,
  `
  -- Where each match came from, and which version of the person's preferences it was scored against.
  ALTER TABLE matches ADD COLUMN found_via TEXT;
  ALTER TABLE matches ADD COLUMN run_id INTEGER;
  ALTER TABLE matches ADD COLUMN prefs INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE profiles ADD COLUMN prefs INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE applications ADD COLUMN notes TEXT;

  -- Emails about an application (interview invites, rejections...), so the app can show them on the job.
  CREATE TABLE application_emails (
    id INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL,
    from_name TEXT NOT NULL DEFAULT '',
    from_addr TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,            -- received | viewed | interview | offer | rejected
    seen INTEGER NOT NULL DEFAULT 0,
    UNIQUE (application_id, message_id)
  );
  `,
  `
  -- A company's own careers site (Workday, Oracle or its own page), for companies without an open job board.
  CREATE TABLE company_careers (
    key TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    kind TEXT NOT NULL,              -- workday | oracle | page
    url TEXT NOT NULL,
    checked_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  -- Drafts started from the Jobs page are written in the background, one at a time.
  ALTER TABLE applications ADD COLUMN draft_state TEXT;   -- NULL (done) | queued | drafting | failed
  ALTER TABLE applications ADD COLUMN draft_error TEXT;
  `,
];

function migrate(d: DatabaseSync) {
  d.exec("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY)");
  const row = d.prepare("SELECT MAX(version) AS v FROM _migrations").get() as { v: number | null };
  const current = row.v ?? 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    d.exec("BEGIN");
    try {
      d.exec(MIGRATIONS[i]);
      d.prepare("INSERT INTO _migrations (version) VALUES (?)").run(i + 1);
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
  }
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
