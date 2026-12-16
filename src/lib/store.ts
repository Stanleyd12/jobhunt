import { canQuickApply } from "./ats/types";
import "server-only";
import { getDb, parseJson } from "./db";
import type { LinkedInSearch } from "./sources/linkedin";
import { activeProfileId } from "./profile";
import { ageDays, parsePay, workplaceOf, type Pay, type Workplace } from "./jobfacts";

// ---------- sources ----------
export interface SourceRow {
  id: number;
  kind: string;
  label: string;
  /** A LinkedIn search, or a company to check ({ name, why, ats, board }). */
  config: LinkedInSearch & { name?: string; why?: string; ats?: string | null; board?: string | null; careersUrl?: string | null };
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

export function addCompanySource(name: string, careersUrl: string | null = null) {
  getDb()
    .prepare("INSERT INTO sources (kind, label, config, profile_id) VALUES ('company', ?, ?, ?)")
    .run(name, JSON.stringify({ name, why: "Added by you", ats: null, board: null, careersUrl }), activeProfileId());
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
  /** For drafts started from the Jobs page: still being written, or failed. */
  draftState: string | null;
  pay: Pay | null;
  workplace: Workplace;
  /** Days since posted (or found). */
  age: number | null;
  /** Where the app found it, e.g. "Remotive" or "LinkedIn search: Python Engineer · Remote". */
  foundVia: string | null;
  /** When it was first found (SQL time). */
  foundAt: string | null;
  /** Found by the newest search for this track. */
  isNew: boolean;
  /** Scored before the person last changed what they want; a recheck is queued. */
  outdated: boolean;
}

export function listFeed(profileId: number, minScore: number): FeedJob[] {
  const db = getDb();
  const prof = db.prepare("SELECT prefs FROM profiles WHERE id = ?").get(profileId) as { prefs: number } | undefined;
  const run = db.prepare("SELECT id FROM runs WHERE profile_id = ? ORDER BY id DESC LIMIT 1").get(profileId) as { id: number } | undefined;
  const rows = db
    .prepare(
      `SELECT j.*, m.score, m.summary, m.reasons, m.gaps, m.dealbreakers, m.found_via, m.run_id, m.prefs AS m_prefs,
              m.created_at AS found_at, a.status AS app_status, a.draft_state,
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
    draftState: (r.draft_state as string) ?? null,
    pay: parsePay(r.salary as string | null, r.description as string | null),
    workplace: workplaceOf({
      remote: r.remote == null ? null : Boolean(r.remote),
      location: (r.location as string) ?? null,
      title: String(r.title),
      description: (r.description as string) ?? null,
    }),
    age: ageDays((r.posted_at as string) ?? null, (r.created_at as string) ?? null),
    foundVia: (r.found_via as string) ?? null,
    foundAt: (r.found_at as string) ?? null,
    isNew: run != null && Number(r.run_id) === run.id,
    outdated: r.score != null && Number(r.m_prefs ?? 0) < (prof?.prefs ?? 0),
  }));
}

// ---------- feed filters ----------
export interface FeedFilter {
  sort: "best" | "new" | "pay";
  /** Only postings from the last N days (0 = any age). */
  days: number;
  where: "" | "remote" | "hybrid" | "onsite";
  /** Text that must appear in the location, e.g. "Miami". */
  place: string;
  /** Lowest yearly pay; jobs that don't list pay are kept unless `paidOnly`. */
  pay: number;
  paidOnly: boolean;
  quickOnly: boolean;
  /** Only jobs the newest search found. */
  newOnly: boolean;
}

export const DEFAULT_FILTER: FeedFilter = { sort: "best", days: 7, where: "", place: "", pay: 0, paidOnly: false, quickOnly: false, newOnly: false };

export function filterFromParams(sp: Record<string, string | string[] | undefined>): FeedFilter {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const sort = one("sort");
  const where = one("where");
  return {
    sort: sort === "new" || sort === "pay" ? sort : "best",
    days: one("days") === "" ? DEFAULT_FILTER.days : Math.max(0, Number(one("days")) || 0),
    where: where === "remote" || where === "hybrid" || where === "onsite" ? where : "",
    place: one("place").trim(),
    pay: Math.max(0, Number(one("pay")) || 0),
    paidOnly: one("paid") === "1",
    quickOnly: one("quick") === "1",
    newOnly: one("new") === "1",
  };
}

type FilterKey = "days" | "where" | "place" | "pay" | "paid" | "quick" | "new";

/** Each filter as a separate test, so the page can say how many jobs each one hides. */
function checks(f: FeedFilter): [FilterKey, (j: FeedJob) => boolean][] {
  const place = f.place.toLowerCase();
  const out: [FilterKey, (j: FeedJob) => boolean][] = [];
  if (f.days) out.push(["days", (j) => j.age == null || j.age <= f.days]);
  if (f.where) out.push(["where", (j) => j.workplace === f.where]);
  if (place) out.push(["place", (j) => (j.location ?? "").toLowerCase().includes(place)]);
  if (f.pay) out.push(["pay", (j) => !j.pay || j.pay.max >= f.pay]);
  if (f.paidOnly) out.push(["paid", (j) => !!j.pay]);
  if (f.quickOnly) out.push(["quick", (j) => canQuickApply(j.ats)]);
  if (f.newOnly) out.push(["new", (j) => j.isNew]);
  return out;
}

/** Apply the Jobs page filters and sort. Pure, so it's easy to test. */
export function applyFilter(jobs: FeedJob[], f: FeedFilter): FeedJob[] {
  const tests = checks(f);
  const out = jobs.filter((j) => tests.every(([, t]) => t(j)));
  const by = {
    best: (a: FeedJob, b: FeedJob) => (b.score ?? -1) - (a.score ?? -1) || (a.age ?? 9999) - (b.age ?? 9999),
    new: (a: FeedJob, b: FeedJob) => (a.age ?? 9999) - (b.age ?? 9999),
    pay: (a: FeedJob, b: FeedJob) => (b.pay?.max ?? 0) - (a.pay?.max ?? 0),
  }[f.sort];
  return out.sort(by);
}

/**
 * For each filter that's on, how many more jobs would show if just that filter were off.
 * Lets the page say "40 more are older than a week" instead of a bare count.
 */
export function hiddenBy(jobs: FeedJob[], f: FeedFilter): { key: FilterKey; count: number }[] {
  const tests = checks(f);
  return tests
    .map(([key], i) => ({
      key,
      count: jobs.filter((j) => !tests[i][1](j) && tests.every(([, t], k) => k === i || t(j))).length,
    }))
    .filter((h) => h.count > 0);
}

/** The places jobs in the feed are in, most common first, for the place filter. */
export function topPlaces(jobs: FeedJob[], n = 12): string[] {
  const counts = new Map<string, number>();
  for (const j of jobs) {
    const city = (j.location ?? "").split(/[,(;|]/)[0].trim();
    if (!city || /^remote$/i.test(city)) continue;
    counts.set(city, (counts.get(city) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([c]) => c);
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
