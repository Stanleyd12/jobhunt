import "server-only";
import { getDb, parseJson } from "./db";
import { parsePay, workplaceOf, type Pay, type Workplace } from "./jobfacts";
import { emailLink } from "./email";
import type { AppStatus } from "./store";
import { canQuickApply } from "./ats/types";

/** One email about an application: an interview invite, a rejection, "we got your application"... */
export interface AppEmail {
  id: number;
  applicationId: number;
  jobId: number;
  company: string;
  title: string;
  fromName: string;
  fromAddr: string;
  subject: string;
  receivedAt: string;
  summary: string;
  status: string;
  seen: boolean;
  /** Opens the email in Gmail, when the account is Gmail. */
  link: string | null;
}

function toEmail(r: Record<string, unknown>): AppEmail {
  return {
    id: Number(r.id),
    applicationId: Number(r.application_id),
    jobId: Number(r.job_id),
    company: String(r.company ?? ""),
    title: String(r.title ?? ""),
    fromName: String(r.from_name),
    fromAddr: String(r.from_addr),
    subject: String(r.subject),
    receivedAt: String(r.received_at),
    summary: String(r.summary),
    status: String(r.status),
    seen: Boolean(r.seen),
    link: emailLink(String(r.message_id)),
  };
}

/** Emails about your applications you haven't opened in the app yet, newest first. */
export function emailNews(profileId: number): AppEmail[] {
  const rows = getDb()
    .prepare(
      `SELECT e.*, a.job_id, j.company, j.title FROM application_emails e
       JOIN applications a ON a.id = e.application_id JOIN jobs j ON j.id = a.job_id
       WHERE a.profile_id = ? AND e.seen = 0 ORDER BY e.received_at DESC LIMIT 20`,
    )
    .all(profileId) as Record<string, unknown>[];
  return rows.map(toEmail);
}

export interface AppliedRow {
  id: number;
  jobId: number;
  company: string;
  title: string;
  status: AppStatus;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  location: string | null;
  workplace: Workplace;
  pay: Pay | null;
  score: number | null;
  /** The newest email about it, if any. */
  lastEmail: { subject: string; status: string; summary: string; receivedAt: string } | null;
  unseen: number;
  /** Sent over three weeks ago with no update since. */
  stale: boolean;
  /** Found in the person's email (applied before using the app). */
  fromEmail: boolean;
  /** Drafts: still being written in the background, or failed. */
  draftState: string | null;
  draftError: string | null;
  /** Drafts: the form is read and answers are written. */
  hasDraft: boolean;
  /** We can fill in this company's form (Quick apply). */
  fillable: boolean;
}

/** Sent applications (or drafts), newest activity first. */
export function listApplied(profileId: number, which: "sent" | "drafts"): AppliedRow[] {
  const rows = getDb()
    .prepare(
      `SELECT a.id, a.job_id, a.status, a.channel, a.draft_state, a.draft_error, a.draft IS NOT NULL AS has_draft, j.ats, a.sent_at, a.created_at, a.updated_at, j.company, j.title, j.location, j.remote,
              j.salary, j.description, m.score,
              (a.status = 'sent' AND a.sent_at < datetime('now', '-21 days')) AS stale,
              (SELECT COUNT(*) FROM application_emails e WHERE e.application_id = a.id AND e.seen = 0) AS unseen,
              (SELECT json_object('subject', subject, 'status', status, 'summary', summary, 'receivedAt', received_at)
                 FROM application_emails e WHERE e.application_id = a.id ORDER BY received_at DESC LIMIT 1) AS last_email
       FROM applications a JOIN jobs j ON j.id = a.job_id
       LEFT JOIN matches m ON m.job_id = a.job_id AND m.profile_id = a.profile_id
       WHERE a.profile_id = ? AND ${which === "drafts" ? "a.status = 'drafted'" : "a.status != 'drafted'"}
       ORDER BY COALESCE(a.sent_at, a.created_at) DESC`,
    )
    .all(profileId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    jobId: Number(r.job_id),
    company: String(r.company),
    title: String(r.title),
    status: r.status as AppStatus,
    sentAt: (r.sent_at as string) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    location: (r.location as string) ?? null,
    workplace: workplaceOf({
      remote: r.remote == null ? null : Boolean(r.remote),
      location: (r.location as string) ?? null,
      title: String(r.title),
      description: (r.description as string) ?? null,
    }),
    pay: parsePay(r.salary as string | null, r.description as string | null),
    score: r.score == null ? null : Number(r.score),
    lastEmail: parseJson(r.last_email, null),
    unseen: Number(r.unseen),
    stale: Boolean(r.stale),
    fromEmail: r.channel === "email_import",
    draftState: (r.draft_state as string) ?? null,
    draftError: (r.draft_error as string) ?? null,
    hasDraft: Boolean(r.has_draft),
    fillable: canQuickApply(String(r.ats)),
  }));
}

export interface AppliedDetail extends AppliedRow {
  applyUrl: string;
  description: string | null;
  postedAt: string | null;
  foundVia: string | null;
  summary: string | null;
  reasons: string[];
  gaps: string[];
  notes: string;
  sent: { label: string; value: string }[];
  events: { status: string; note: string | null; at: string }[];
  emails: AppEmail[];
}

export function appliedDetail(profileId: number, jobId: number): AppliedDetail | null {
  const db = getDb();
  const base = [...listApplied(profileId, "sent"), ...listApplied(profileId, "drafts")].find((a) => a.jobId === jobId);
  if (!base) return null;
  const r = db
    .prepare(
      `SELECT a.snapshot, a.notes, j.apply_url, j.description, j.posted_at, m.found_via, m.summary, m.reasons, m.gaps
       FROM applications a JOIN jobs j ON j.id = a.job_id LEFT JOIN matches m ON m.job_id = a.job_id AND m.profile_id = a.profile_id
       WHERE a.id = ?`,
    )
    .get(base.id) as Record<string, unknown>;
  const events = db
    .prepare("SELECT status, note, at FROM application_events WHERE application_id = ? ORDER BY at DESC, id DESC")
    .all(base.id) as { status: string; note: string | null; at: string }[];
  const emails = (
    db
      .prepare(
        `SELECT e.*, ? AS job_id, ? AS company, ? AS title FROM application_emails e WHERE e.application_id = ? ORDER BY received_at DESC`,
      )
      .all(jobId, base.company, base.title, base.id) as Record<string, unknown>[]
  ).map(toEmail);
  return {
    ...base,
    applyUrl: String(r.apply_url),
    description: (r.description as string) ?? null,
    postedAt: (r.posted_at as string) ?? null,
    foundVia: (r.found_via as string) ?? null,
    summary: (r.summary as string) ?? null,
    reasons: parseJson<string[]>(r.reasons, []),
    gaps: parseJson<string[]>(r.gaps, []),
    notes: (r.notes as string) ?? "",
    sent: parseJson<{ label: string; value: string }[]>(r.snapshot, []),
    events,
    emails,
  };
}

export function markEmailsSeen(applicationId: number) {
  getDb().prepare("UPDATE application_emails SET seen = 1 WHERE application_id = ?").run(applicationId);
}

export function markEmailSeen(id: number) {
  getDb().prepare("UPDATE application_emails SET seen = 1 WHERE id = ?").run(id);
}

export function saveNotes(profileId: number, jobId: number, notes: string) {
  getDb()
    .prepare("UPDATE applications SET notes = ?, updated_at = datetime('now') WHERE profile_id = ? AND job_id = ?")
    .run(notes.slice(0, 5000), profileId, jobId);
}

/** Plain words for each status, and for what an email said. */
export const STATUS_WORD: Record<string, string> = {
  drafted: "Draft",
  sent: "Sent, waiting",
  received: "They got it",
  viewed: "Viewed",
  interview: "Interview",
  offer: "Offer",
  rejected: "Not moving forward",
  ghosted: "No reply",
  withdrawn: "Withdrawn",
};
