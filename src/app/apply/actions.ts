"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { getProfile } from "@/lib/profile";
import { hasApiKey } from "@/lib/claude";
import { dismissJob, setApplicationStatus } from "@/lib/store";
import { updateSession } from "@/lib/apply/session";
import { getDraft, markSent, prepareApplication, send, updateAnswers } from "@/lib/apply";
import type { ActionState } from "../actions";

export async function quickApply(_: ActionState, form: FormData): Promise<ActionState> {
  const jobId = Number(form.get("jobId"));
  const profile = getProfile();
  if (!profile) return { ok: false, message: "Upload your resume first." };
  if (!hasApiKey()) return { ok: false, message: "Add your Claude API key to .env first." };
  const existing = getDraft(profile.id, jobId);
  if (!existing?.draft || form.get("redo") === "1") {
    try {
      await prepareApplication(jobId);
      getDb().prepare("UPDATE applications SET draft_state = NULL, draft_error = NULL WHERE profile_id = ? AND job_id = ?").run(profile.id, jobId);
    } catch (e) {
      return { ok: false, message: `Couldn't prepare it: ${(e as Error).message.split("\n")[0]}` };
    }
  }
  redirect(`/apply/${jobId}`);
}

function editsFrom(form: FormData) {
  const edits: Record<number, { value?: string; values?: string[] }> = {};
  for (const [key, val] of form.entries()) {
    const m = key.match(/^a(\d+)(\[\])?$/);
    if (!m) continue;
    const i = Number(m[1]);
    edits[i] ??= {};
    if (m[2]) (edits[i].values ??= []).push(String(val));
    else edits[i].value = String(val);
  }
  // A checkbox group with nothing ticked sends nothing; the form marks those with a hidden "g{index}".
  for (const [key] of form.entries()) {
    const g = key.match(/^g(\d+)$/);
    if (g) (edits[Number(g[1])] ??= {}).values ??= [];
  }
  return edits;
}

export async function saveOrSend(_: ActionState, form: FormData): Promise<ActionState> {
  const jobId = Number(form.get("jobId"));
  const intent = String(form.get("intent") ?? "save");
  try {
    updateAnswers(jobId, editsFrom(form));
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  revalidatePath(`/apply/${jobId}`);
  if (intent !== "send") return { ok: true, message: "Saved." };

  const outcome = await send(jobId);
  revalidatePath("/", "layout");
  if (outcome.status === "sent") redirect("/apply?sent=1");
  return { ok: false, message: outcome.message };
}

export async function confirmSent(form: FormData) {
  const jobId = Number(form.get("jobId"));
  markSent(jobId, "Finished in the browser window");
  const p = getProfile();
  if (p) updateSession(p.id, jobId, { state: "sent", message: "You marked it as sent.", active: false });
  revalidatePath("/", "layout");
  redirect("/apply?sent=1");
}

export async function discardDraft(form: FormData) {
  const jobId = Number(form.get("jobId"));
  const profile = getProfile();
  if (profile) {
    getDb().prepare("DELETE FROM applications WHERE profile_id = ? AND job_id = ? AND status = 'drafted'").run(profile.id, jobId);
  }
  revalidatePath("/", "layout");
  redirect("/apply");
}

/** Apply session: not for me, show the next one. */
export async function skipJob(form: FormData) {
  const profile = getProfile();
  if (profile) dismissJob(profile.id, Number(form.get("jobId")));
  revalidatePath("/", "layout");
  redirect("/apply");
}

/** Apply session: applied on their site myself, show the next one. */
export async function appliedElsewhere(form: FormData) {
  const profile = getProfile();
  if (profile) setApplicationStatus(profile.id, Number(form.get("jobId")), "sent", "Applied on the company site");
  revalidatePath("/", "layout");
  redirect("/apply?sent=1");
}
