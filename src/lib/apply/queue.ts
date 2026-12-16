import "server-only";
import { getDb } from "../db";
import { canQuickApply } from "../ats/types";
import { prepareApplication } from "./index";

/**
 * Drafts started from the Jobs page ("Start draft"). Each is written in the background, one at a time,
 * so the person can keep browsing and later finish them from Drafts. Nothing is ever sent from here.
 */

export type DraftState = "queued" | "drafting" | "failed" | null;

const g = globalThis as unknown as { __jobhuntDrafts?: Promise<void> | null };

/** Add a job to the drafts list and start writing its draft. Jobs we can't fill in are saved for later as they are. */
export function queueDraft(profileId: number, jobId: number): "queued" | "saved" | "exists" {
  const db = getDb();
  const job = db.prepare("SELECT ats FROM jobs WHERE id = ?").get(jobId) as { ats: string } | undefined;
  if (!job) throw new Error("No such job");
  const fillable = canQuickApply(job.ats);
  const res = db
    .prepare(
      `INSERT INTO applications (profile_id, job_id, status, draft_state) VALUES (?, ?, 'drafted', ?)
       ON CONFLICT (profile_id, job_id) DO NOTHING`,
    )
    .run(profileId, jobId, fillable ? "queued" : null);
  if (!res.changes) {
    // Already a draft: try again if writing it failed before.
    const retried = db
      .prepare("UPDATE applications SET draft_state = 'queued', draft_error = NULL WHERE profile_id = ? AND job_id = ? AND draft_state = 'failed'")
      .run(profileId, jobId).changes;
    if (!retried) return "exists";
  }
  if (fillable) kickDraftQueue();
  return fillable ? "queued" : "saved";
}

/** Start the background writer if there's work and it isn't running. Safe to call on every page load. */
export function kickDraftQueue() {
  if (g.__jobhuntDrafts) return;
  const db = getDb();
  // A draft left "drafting" by a restart goes back in line.
  db.prepare("UPDATE applications SET draft_state = 'queued' WHERE draft_state = 'drafting'").run();
  if (!db.prepare("SELECT 1 FROM applications WHERE draft_state = 'queued' LIMIT 1").get()) return;
  g.__jobhuntDrafts = work().finally(() => {
    g.__jobhuntDrafts = null;
  });
}

export function isDrafting() {
  return !!g.__jobhuntDrafts;
}

async function work() {
  const db = getDb();
  for (;;) {
    const next = db
      .prepare("SELECT profile_id, job_id, draft FROM applications WHERE draft_state = 'queued' AND status = 'drafted' ORDER BY created_at, id LIMIT 1")
      .get() as { profile_id: number; job_id: number; draft: string | null } | undefined;
    if (!next) return;
    if (next.draft) {
      // Drafted meanwhile with Quick apply.
      db.prepare("UPDATE applications SET draft_state = NULL WHERE profile_id = ? AND job_id = ?").run(next.profile_id, next.job_id);
      continue;
    }
    db.prepare("UPDATE applications SET draft_state = 'drafting' WHERE profile_id = ? AND job_id = ?").run(next.profile_id, next.job_id);
    try {
      await prepareApplication(next.job_id, next.profile_id);
      db.prepare("UPDATE applications SET draft_state = NULL, draft_error = NULL WHERE profile_id = ? AND job_id = ?").run(next.profile_id, next.job_id);
    } catch (e) {
      db.prepare("UPDATE applications SET draft_state = 'failed', draft_error = ? WHERE profile_id = ? AND job_id = ?").run(
        (e as Error).message.split("\n")[0].slice(0, 300),
        next.profile_id,
        next.job_id,
      );
    }
  }
}
