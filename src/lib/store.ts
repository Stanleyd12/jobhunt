import "server-only";
import { getDb, parseJson } from "./db";
import type { LinkedInSearch } from "./sources/linkedin";
import { activeProfileId } from "./profile";

// ---------- sources ----------
export interface SourceRow {
  id: number;
  kind: string;
  label: string;
  /** A LinkedIn search, or a company to check ({ name, why, ats, board }). */
  config: LinkedInSearch & { name?: string; why?: string; ats?: string | null; board?: string | null };
  enabled: boolean;
  auto: boolean;
  lastRunAt: string | null;
}

/** Sources for one career track (the open one by default), plus any shared ones. */
export function listSources(profileId: number | null = activeProfileId()): SourceRow[] {
  const rows = getDb()
    .prepare("SELECT * FROM sources WHERE profile_id IS NULL OR profile_id = ? ORDER BY id")
    .all(profileId ?? -1) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    kind: String(r.kind),
    label: String(r.label),
    config: parseJson<LinkedInSearch>(r.config, { keywords: "", location: "" }),
    enabled: Boolean(r.enabled),
    auto: Boolean(r.auto),
    lastRunAt: (r.last_run_at as string) ?? null,
  }));
}

export function addLinkedInSearch(s: LinkedInSearch) {
  const label = `${s.keywords} · ${s.location || "anywhere"}${s.workplace ? ` · ${s.workplace}` : ""}`;
  getDb()
    .prepare("INSERT INTO sources (kind, label, config, profile_id) VALUES ('linkedin_search', ?, ?, ?)")
    .run(label, JSON.stringify(s), activeProfileId());
}

export function addCompanySource(name: string) {
  getDb()
    .prepare("INSERT INTO sources (kind, label, config, profile_id) VALUES ('company', ?, ?, ?)")
    .run(name, JSON.stringify({ name, why: "Added by you", ats: null, board: null }), activeProfileId());
}

export function deleteSource(id: number) {
  getDb().prepare("DELETE FROM sources WHERE id = ?").run(id);
}

export function markSourceRun(id: number) {
  getDb().prepare("UPDATE sources SET last_run_at = datetime('now') WHERE id = ?").run(id);
}

// ---------- feed ----------
export interface FeedJob {
  id: number;
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  salary: string | null;
  ats: string;
  applyUrl: string;
  postedAt: string | null;
  linkedinUrl: string | null;
  score: number | null;
  summary: string | null;
  reasons: string[];
  gaps: string[];
  dealbreakers: string[];
  applicationStatus: string | null;
}

export function listFeed(profileId: number, minScore: number): FeedJob[] {
  const rows = getDb()
    .prepare(
      `SELECT j.*, m.score, m.summary, m.reasons, m.gaps, m.dealbreakers, a.status AS app_status,
              (SELECT url FROM listings l WHERE l.job_id = j.id AND l.source = 'linkedin' LIMIT 1) AS linkedin_url
       FROM jobs j
       LEFT JOIN matches m ON m.job_id = j.id AND m.profile_id = ?
       LEFT JOIN applications a ON a.job_id = j.id AND a.profile_id = ?
       WHERE j.status = 'open' AND COALESCE(m.dismissed, 0) = 0 AND (m.score IS NULL OR m.score >= ?)
       ORDER BY COALESCE(a.status, 'drafted') != 'drafted', m.score DESC NULLS LAST, j.created_at DESC
       LIMIT 200`,
    )
    .all(profileId, profileId, minScore) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    company: String(r.company),
    title: String(r.title),
    location: (r.location as string) ?? null,
    remote: r.remote == null ? null : Boolean(r.remote),
    salary: (r.salary as string) ?? null,
    ats: String(r.ats),
    applyUrl: String(r.apply_url),
    postedAt: (r.posted_at as string) ?? null,
    linkedinUrl: (r.linkedin_url as string) ?? null,
    score: r.score == null ? null : Number(r.score),
    summary: (r.summary as string) ?? null,
    reasons: parseJson<string[]>(r.reasons, []),
    gaps: parseJson<string[]>(r.gaps, []),
    dealbreakers: parseJson<string[]>(r.dealbreakers, []),
    applicationStatus: (r.app_status as string) ?? null,
  }));
}

export function unresolvedCount(): number {
  const r = getDb()
    .prepare("SELECT COUNT(*) AS n FROM listings WHERE resolve_status IN ('not_found', 'easy_apply_only')")
    .get() as { n: number };
  return r.n;
}

export function dismissJob(profileId: number, jobId: number) {
  getDb().prepare("UPDATE matches SET dismissed = 1 WHERE job_id = ? AND profile_id = ?").run(jobId, profileId);
}

// ---------- applications / tracker ----------
export const STATUSES = ["drafted", "sent", "viewed", "interview", "offer", "rejected", "ghosted", "withdrawn"] as const;
export type AppStatus = (typeof STATUSES)[number];

export interface TrackerRow {
  id: number;
  jobId: number;
  company: string;
  title: string;
  location: string | null;
  applyUrl: string;
  status: AppStatus;
  score: number | null;
  summary: string | null;
  sentAt: string | null;
  updatedAt: string;
  /** Sent over three weeks ago with no update since. */
  stale: boolean;
}

export function listApplications(profileId: number): TrackerRow[] {
  const rows = getDb()
    .prepare(
      `SELECT a.id, a.job_id, a.status, a.sent_at, a.updated_at, j.company, j.title, j.location, j.apply_url, m.score, m.summary,
              (a.status = 'sent' AND a.sent_at < datetime('now', '-21 days')) AS stale
       FROM applications a JOIN jobs j ON j.id = a.job_id
       LEFT JOIN matches m ON m.job_id = a.job_id AND m.profile_id = a.profile_id
       WHERE a.profile_id = ? ORDER BY a.updated_at DESC`,
    )
    .all(profileId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    jobId: Number(r.job_id),
    company: String(r.company),
    title: String(r.title),
    location: (r.location as string) ?? null,
    applyUrl: String(r.apply_url),
    status: r.status as AppStatus,
    score: r.score == null ? null : Number(r.score),
    summary: (r.summary as string) ?? null,
    stale: Boolean(r.stale),
    sentAt: (r.sent_at as string) ?? null,
    updatedAt: String(r.updated_at),
  }));
}

export function setApplicationStatus(profileId: number, jobId: number, status: AppStatus, note?: string) {
  const db = getDb();
  db.prepare(
    `INSERT INTO applications (profile_id, job_id, status, sent_at) VALUES (?, ?, ?, CASE WHEN ? = 'sent' THEN datetime('now') END)
     ON CONFLICT (profile_id, job_id) DO UPDATE SET status = excluded.status, updated_at = datetime('now'),
       sent_at = COALESCE(applications.sent_at, excluded.sent_at)`,
  ).run(profileId, jobId, status, status);
  const app = db.prepare("SELECT id FROM applications WHERE profile_id = ? AND job_id = ?").get(profileId, jobId) as {
    id: number;
  };
  db.prepare("INSERT INTO application_events (application_id, status, note) VALUES (?, ?, ?)").run(app.id, status, note ?? null);
}

/** Sends in the last 24 hours, for the daily cap. */
export function sentToday(profileId: number): number {
  const r = getDb()
    .prepare("SELECT COUNT(*) AS n FROM applications WHERE profile_id = ? AND sent_at >= datetime('now', '-1 day')")
    .get(profileId) as { n: number };
  return r.n;
}
