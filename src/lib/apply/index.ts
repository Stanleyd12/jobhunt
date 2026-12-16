import "server-only";
import { getDb, parseJson } from "../db";
import { canQuickApply } from "../ats/types";
import { getProfile, getResumeFile } from "../profile";
import { setApplicationStatus } from "../store";
import { launchBrowser, newContext } from "./browser";
import { draftAnswers, type DraftAnswer } from "./draft";
import { listSavedAnswers, markUsed, saveAnswer } from "./memory";
import { formUrl, readForm } from "./form";
import { openWindows, sendApplication, type SendOutcome } from "./submit";
import { closeStaleSessions, startSession, updateSession } from "./session";
import { emailAccount, waitForEmailCode } from "../email";

export const DAILY_CAP = Number(process.env.JOBHUNT_DAILY_CAP ?? 15);
export const MIN_GAP_MINUTES = Number(process.env.JOBHUNT_MIN_GAP_MINUTES ?? 3);
export const PER_COMPANY_30D = 2;

export interface Draft {
  formUrl: string;
  answers: DraftAnswer[];
  hasCaptcha: boolean;
  needsAccount: boolean;
  preparedAt: string;
  /** Set when Send handed off to the user's browser window and we're waiting for them to confirm. */
  awaitingConfirmation?: boolean;
  lastMessage?: string;
}

interface JobRow {
  id: number;
  company: string;
  title: string;
  description: string | null;
  ats: string;
  ats_board: string | null;
  ats_job_id: string | null;
  apply_url: string;
}

function getJob(jobId: number): JobRow {
  const job = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRow | undefined;
  if (!job) throw new Error("Job not found");
  return job;
}

export function getDraft(profileId: number, jobId: number): { id: number; status: string; draft: Draft | null } | null {
  const row = getDb()
    .prepare("SELECT id, status, draft FROM applications WHERE profile_id = ? AND job_id = ?")
    .get(profileId, jobId) as { id: number; status: string; draft: string | null } | undefined;
  return row ? { id: row.id, status: row.status, draft: parseJson<Draft | null>(row.draft, null) } : null;
}

function saveDraft(profileId: number, jobId: number, draft: Draft) {
  getDb()
    .prepare(
      `INSERT INTO applications (profile_id, job_id, status, draft) VALUES (?, ?, 'drafted', ?)
       ON CONFLICT (profile_id, job_id) DO UPDATE SET draft = excluded.draft, updated_at = datetime('now')`,
    )
    .run(profileId, jobId, JSON.stringify(draft));
}

/** Read the real application form and draft every answer. Nothing is sent. */
export async function prepareApplication(jobId: number, profileId?: number): Promise<Draft> {
  const profile = getProfile(profileId);
  if (!profile) throw new Error("Upload your resume first.");
  const job = getJob(jobId);
  if (!canQuickApply(job.ats)) {
    throw new Error("We only have a job site link for this one, so Quick apply can't read the form yet. Open it and press Apply there.");
  }
  const url = formUrl(job);

  const browser = await launchBrowser({ headless: true });
  let snap;
  try {
    const page = await (await newContext(browser)).newPage();
    snap = await readForm(page, url);
  } finally {
    await browser.close();
  }

  const draft: Draft = {
    formUrl: snap.url,
    answers: [],
    hasCaptcha: snap.hasCaptcha,
    needsAccount: snap.needsAccount,
    preparedAt: new Date().toISOString(),
  };
  if (!snap.needsAccount && snap.fields.length > 0) {
    draft.answers = await draftAnswers(profile.data, job, snap.fields, listSavedAnswers());
    markUsed(draft.answers.flatMap((a) => (a.savedKey ? [a.savedKey] : [])));
  } else if (!snap.needsAccount) {
    draft.lastMessage = "Couldn't find an application form on that page. Open it and apply there.";
  }
  saveDraft(profile.id, jobId, draft);
  return draft;
}

/** Apply the user's edits from the preview screen. */
export function updateAnswers(jobId: number, edits: Record<number, { value?: string; values?: string[] }>) {
  const profile = getProfile();
  if (!profile) throw new Error("No profile");
  const current = getDraft(profile.id, jobId);
  if (!current?.draft) throw new Error("No draft for this job");
  const draft = current.draft;
  draft.answers = draft.answers.map((a, i) => {
    const e = edits[i];
    if (!e) return a;
    const value = e.value ?? a.value;
    const values = e.values ?? a.values;
    const changed = value !== a.value || values.join("|") !== a.values.join("|");
    if (!changed) return a;
    // Remember it, so the next form that asks the same question is filled in already.
    saveAnswer(a.field, value, values);
    return { ...a, value, values, source: "user" as const, note: "" };
  });
  saveDraft(profile.id, jobId, draft);
}

/** Why Send is blocked right now, or null when it's fine to send. */
export function pacingBlock(profileId: number, company: string): string | null {
  const db = getDb();
  const today = (db
    .prepare("SELECT COUNT(*) AS n FROM applications WHERE profile_id = ? AND sent_at >= datetime('now', '-1 day')")
    .get(profileId) as { n: number }).n;
  if (today >= DAILY_CAP) return `You've sent ${today} applications in the last 24 hours, which is your daily cap of ${DAILY_CAP}.`;
  const last = db
    .prepare("SELECT (julianday('now') - julianday(MAX(sent_at))) * 1440 AS mins FROM applications WHERE profile_id = ? AND sent_at IS NOT NULL")
    .get(profileId) as { mins: number | null };
  if (last.mins != null && last.mins < MIN_GAP_MINUTES) {
    const wait = Math.ceil(MIN_GAP_MINUTES - last.mins);
    return `Wait about ${wait} more minute(s) before the next send, so you apply at a human pace.`;
  }
  const sameCo = (db
    .prepare(
      `SELECT COUNT(*) AS n FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE a.profile_id = ? AND lower(j.company) = lower(?) AND a.sent_at >= datetime('now', '-30 days')`,
    )
    .get(profileId, company) as { n: number }).n;
  if (sameCo >= PER_COMPANY_30D) return `You've already applied to ${company} ${sameCo} times in the last 30 days.`;
  return null;
}

export function missingRequired(draft: Draft): string[] {
  return draft.answers
    .filter((a) => a.field.required && a.source !== "resume")
    .filter((a) => (a.field.type === "checkbox" && a.field.group ? a.values.length === 0 : !a.value) && a.field.type !== "file")
    .map((a) => a.field.label);
}

export async function send(jobId: number): Promise<SendOutcome> {
  const profile = getProfile();
  if (!profile) return { status: "error", message: "No profile" };
  const job = getJob(jobId);
  const current = getDraft(profile.id, jobId);
  if (!current?.draft) return { status: "error", message: "Prepare the application first." };
  if (current.status !== "drafted") return { status: "error", message: `Already ${current.status}.` };
  const draft = current.draft;

  const blocked = pacingBlock(profile.id, job.company);
  if (blocked) return { status: "error", message: blocked };
  const missing = missingRequired(draft);
  if (missing.length) return { status: "error", message: `Fill these required fields first: ${missing.join(", ")}` };

  const resume = getResumeFile(profile.id);
  const profileId = profile.id;
  startSession(profileId, jobId);
  const outcome = await sendApplication({
    key: `${profileId}:${jobId}`,
    url: draft.formUrl,
    answers: draft.answers,
    resume,
    autoSubmit: process.env.JOBHUNT_SUBMIT_MODE !== "manual",
    hooks: {
      onState: (u) => updateSession(profileId, jobId, u),
      onSent: (url) => markSent(jobId, url, profileId),
      findCode: emailAccount()
        ? (since) => waitForEmailCode({ since, hints: [job.company, draft.formUrl.match(/greenhouse|lever|ashby|workable|smartrecruiters/i)?.[0] ?? ""] })
        : undefined,
    },
  });

  if (outcome.status !== "sent") {
    const latest = getDraft(profileId, jobId)?.draft ?? draft;
    saveDraft(profileId, jobId, { ...latest, awaitingConfirmation: true, lastMessage: outcome.message });
  }
  return outcome;
}

/** Record exactly what was sent, then move the application to "sent". */
export function markSent(jobId: number, note?: string, profileId?: number) {
  const profile = getProfile(profileId);
  if (!profile) return;
  const current = getDraft(profile.id, jobId);
  const snapshot = current?.draft
    ? current.draft.answers.map((a) => ({ label: a.field.label, value: a.field.type === "file" ? (a.source === "resume" ? "Resume attached" : "") : a.values.length ? a.values.join(", ") : a.value }))
    : [];
  getDb()
    .prepare("UPDATE applications SET snapshot = ? WHERE profile_id = ? AND job_id = ?")
    .run(JSON.stringify(snapshot), profile.id, jobId);
  setApplicationStatus(profile.id, jobId, "sent", note);
  getDb()
    .prepare("UPDATE applications SET sent_at = COALESCE(sent_at, datetime('now')) WHERE profile_id = ? AND job_id = ?")
    .run(profile.id, jobId);
}

/** Called on page loads: a window that no longer exists (e.g. after a restart) is marked closed. */
export function tidySendSessions() {
  closeStaleSessions((key) => openWindows.has(key));
}
