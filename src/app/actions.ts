"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  buildProfile,
  createProfile,
  deleteProfile,
  getProfile,
  listProfiles,
  parseResume,
  refineTargets,
  saveProfile,
  setActiveProfile,
  type Profile,
  type ResumeFile,
} from "@/lib/profile";
import { resumePdf } from "@/lib/resume";
import { deleteSavedAnswer, updateSavedAnswer } from "@/lib/apply/memory";
import { checkInbox } from "@/lib/inbox";
import { markEmailSeen, saveNotes } from "@/lib/applied";
import { IMPORT_RANGES, startEmailImport } from "@/lib/pastapps";
import { queueDraft } from "@/lib/apply/queue";
import { getDb } from "@/lib/db";
import { emailAccount } from "@/lib/email";
import { addCompanySource, addLinkedInSearch, deleteSource, dismissJob, listSources, markSourceRun, setApplicationStatus, STATUSES, type AppStatus } from "@/lib/store";
import { ingestCompanyUrl, ingestLinkedInIds, rescoreAll, runLinkedInSearch, type RunReport } from "@/lib/pipeline";
import { linkedInJobIdFromUrl, parseAlertEmail } from "@/lib/sources/linkedin";
import { hasApiKey } from "@/lib/claude";
import { startDiscovery } from "@/lib/discovery";

// This app runs locally for one person, so there is no auth layer in v1.
// Before hosting it for others, every action here must check the signed-in user.

export type ActionState = { ok: boolean; message: string } | null;

const lines = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

function describe(r: RunReport): string {
  const parts = [
    `${r.found} found`,
    `${r.new} new`,
    `${r.resolved} on company sites`,
    `${r.viaLinkedIn} to apply via LinkedIn's link`,
    `${r.notFound} Easy Apply only (skipped)`,
    `${r.scored} scored`,
  ];
  const err = r.errors.length ? ` ${r.errors.length} problem(s): ${r.errors.slice(0, 3).join("; ")}` : "";
  return parts.join(", ") + "." + err;
}

export async function uploadResume(_: ActionState, form: FormData): Promise<ActionState> {
  if (!hasApiKey()) return { ok: false, message: "Add ANTHROPIC_API_KEY to your .env file first (see README)." };
  const file = form.get("resume");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a resume file." };
  if (file.size > 10 * 1024 * 1024) return { ok: false, message: "That file is over 10 MB." };
  const preferences = String(form.get("preferences") ?? "");
  const bytes = Buffer.from(await file.arrayBuffer());
  const resume = { name: file.name, type: file.type, bytes };
  try {
    const parsed = await parseResume(resume, preferences);
    const existing = getProfile();
    // Re-uploading without new preferences keeps the ones the user already has.
    const data: Profile = existing && !preferences.trim() ? { ...parsed, track: existing.data.track, targets: existing.data.targets } : parsed;
    saveProfile(data, resume);
  } catch (e) {
    return { ok: false, message: `Couldn't read the resume: ${(e as Error).message}` };
  }
  // From here it runs on its own: plan searches from the profile, search, screen, score.
  startDiscovery("resume", { replan: true });
  revalidatePath("/", "layout");
  redirect("/jobs");
}

export async function updateProfile(_: ActionState, form: FormData): Promise<ActionState> {
  const existing = getProfile();
  if (!existing) return { ok: false, message: "Upload a resume first." };
  const p = existing.data;
  const remote = String(form.get("remote") ?? p.targets.remote) as Profile["targets"]["remote"];
  const next: Profile = {
    ...p,
    track: String(form.get("track") ?? p.track).trim() || p.track,
    name: String(form.get("name") ?? p.name),
    email: String(form.get("email") ?? p.email),
    phone: String(form.get("phone") ?? p.phone),
    location: String(form.get("location") ?? p.location),
    headline: String(form.get("headline") ?? p.headline),
    summary: String(form.get("summary") ?? p.summary),
    skills: lines(form.get("skills")),
    targets: {
      ...p.targets,
      roles: lines(form.get("roles")),
      seniority: String(form.get("seniority") ?? p.targets.seniority),
      locations: lines(form.get("locations")),
      remote,
      min_salary: Number(form.get("min_salary") || 0),
      industries_preferred: lines(form.get("industries_preferred")),
      industries_avoid: lines(form.get("industries_avoid")),
      interests: lines(form.get("interests")),
      must_haves: lines(form.get("must_haves")),
      deal_breakers: lines(form.get("deal_breakers")),
      work_authorization: String(form.get("work_authorization") ?? ""),
    },
  };
  saveProfile(next);
  const targetsChanged = JSON.stringify(next.targets) !== JSON.stringify(p.targets);
  if (targetsChanged) startDiscovery("manual", { replan: true });
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: targetsChanged ? "Saved. New searches are running from your updated targets; see the Jobs page." : "Saved.",
  };
}

/** "Tell us what you want" in plain words: update targets without re-uploading the resume, then search again. */
export async function setPreferences(_: ActionState, form: FormData): Promise<ActionState> {
  if (!hasApiKey()) return { ok: false, message: "Add ANTHROPIC_API_KEY to your .env file first (see README)." };
  const existing = getProfile();
  if (!existing) return { ok: false, message: "Upload a resume first." };
  const wants = String(form.get("wants") ?? "").trim();
  if (wants.length < 10) return { ok: false, message: "Write a sentence or two about what you want." };
  try {
    const targets = await refineTargets(existing.data, wants);
    saveProfile({ ...existing.data, targets });
  } catch (e) {
    return { ok: false, message: `Couldn't update your targets: ${(e as Error).message}` };
  }
  startDiscovery("manual", { replan: true });
  revalidatePath("/", "layout");
  return { ok: true, message: "Got it. I'm rechecking your current jobs against this and running new searches. Jobs update below as they're scored." };
}

export async function addSearch(_: ActionState, form: FormData): Promise<ActionState> {
  const keywords = String(form.get("keywords") ?? "").trim();
  if (!keywords) return { ok: false, message: "Enter a job title or keywords." };
  addLinkedInSearch({
    keywords,
    location: String(form.get("location") ?? "").trim(),
    workplace: String(form.get("workplace") ?? ""),
    maxPages: 3,
  });
  revalidatePath("/sources");
  return { ok: true, message: "Search saved." };
}

export async function removeSource(form: FormData) {
  deleteSource(Number(form.get("id")));
  revalidatePath("/sources");
}

export async function findJobsNow(_: ActionState, form: FormData): Promise<ActionState> {
  if (!getProfile()) return { ok: false, message: "Upload your resume first." };
  const started = startDiscovery("manual", { replan: form.get("replan") === "1" });
  revalidatePath("/", "layout");
  return started ? { ok: true, message: "Looking for new jobs. This page updates as they come in." } : { ok: false, message: "A search is already running." };
}

export async function runSources(_: ActionState, form: FormData): Promise<ActionState> {
  if (!getProfile()) return { ok: false, message: "Upload your resume first so jobs can be scored." };
  const only = form.get("id") ? Number(form.get("id")) : null;
  const sources = listSources().filter((s) => s.kind === "linkedin_search" && s.enabled && (only == null || s.id === only));
  if (!sources.length) return { ok: false, message: "Add a LinkedIn search first." };
  const total: RunReport = { found: 0, new: 0, resolved: 0, notFound: 0, viaLinkedIn: 0, scored: 0, errors: [] };
  for (const s of sources) {
    const r = await runLinkedInSearch(s.config);
    markSourceRun(s.id);
    total.found += r.found;
    total.new += r.new;
    total.resolved += r.resolved;
    total.notFound += r.notFound;
    total.viaLinkedIn += r.viaLinkedIn;
    total.scored += r.scored;
    total.errors.push(...r.errors);
  }
  revalidatePath("/", "layout");
  return { ok: total.errors.length === 0, message: describe(total) };
}

export async function importAlertEmail(_: ActionState, form: FormData): Promise<ActionState> {
  if (!getProfile()) return { ok: false, message: "Upload your resume first so jobs can be scored." };
  let text = String(form.get("email") ?? "");
  const file = form.get("file");
  if (file instanceof File && file.size > 0) text += "\n" + (await file.text());
  const ids = parseAlertEmail(text);
  if (!ids.length) return { ok: false, message: "No LinkedIn job links found in that email." };
  const r = await ingestLinkedInIds(ids.slice(0, 50));
  revalidatePath("/", "layout");
  return { ok: r.errors.length === 0, message: describe(r) };
}

export async function addByLink(_: ActionState, form: FormData): Promise<ActionState> {
  if (!getProfile()) return { ok: false, message: "Upload your resume first so jobs can be scored." };
  const url = String(form.get("url") ?? "").trim();
  if (!/^https?:\/\//.test(url)) return { ok: false, message: "Paste a full link starting with https://" };
  const liId = linkedInJobIdFromUrl(url);
  const r = liId
    ? await ingestLinkedInIds([liId])
    : await ingestCompanyUrl(url, {
        title: String(form.get("title") ?? "").trim() || undefined,
        company: String(form.get("company") ?? "").trim() || undefined,
      });
  revalidatePath("/", "layout");
  return { ok: r.errors.length === 0, message: describe(r) };
}

export async function rescore(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await rescoreAll(form.get("force") === "1");
  revalidatePath("/jobs");
  return { ok: r.errors.length === 0, message: `${r.scored} job(s) scored.` + (r.errors.length ? ` ${r.errors[0]}` : "") };
}

export async function dismiss(form: FormData) {
  const p = getProfile();
  if (!p) return;
  dismissJob(p.id, Number(form.get("jobId")));
  revalidatePath("/jobs");
}

export async function setStatus(form: FormData) {
  const p = getProfile();
  if (!p) return;
  const status = String(form.get("status")) as AppStatus;
  if (!STATUSES.includes(status)) return;
  setApplicationStatus(p.id, Number(form.get("jobId")), status, String(form.get("note") ?? "") || undefined);
  revalidatePath("/", "layout");
}

export async function markApplied(form: FormData) {
  const p = getProfile();
  if (!p) return;
  setApplicationStatus(p.id, Number(form.get("jobId")), "sent", "Applied outside the app");
  revalidatePath("/", "layout");
  if (form.get("redirect")) redirect("/");
}

// ---------- career tracks ----------

/** Make a new career track from the person's own words, a resume, or both. */
export async function createTrack(_: ActionState, form: FormData): Promise<ActionState> {
  if (!hasApiKey()) return { ok: false, message: "Add ANTHROPIC_API_KEY to your .env file first (see README)." };
  const about = String(form.get("about") ?? "").trim();
  const file = form.get("resume");
  let resume: ResumeFile | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > 10 * 1024 * 1024) return { ok: false, message: "That file is over 10 MB." };
    resume = { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) };
  }
  if (!resume && about.length < 20) {
    return { ok: false, message: "Tell me a bit more about yourself and what you want, or add a resume." };
  }
  try {
    const data = await buildProfile({ resume, about });
    // No resume? Write one from what they told us, so Quick apply has something to attach.
    if (!resume && (data.experience.length || data.skills.length)) {
      resume = await resumePdf(data).catch(() => null);
    }
    createProfile(data, resume ?? undefined);
  } catch (e) {
    return { ok: false, message: `Couldn't build your profile: ${(e as Error).message}` };
  }
  startDiscovery("resume", { replan: true });
  revalidatePath("/", "layout");
  redirect("/");
}

export async function switchTrack(form: FormData) {
  const id = Number(form.get("id"));
  if (listProfiles().some((p) => p.id === id)) setActiveProfile(id);
  revalidatePath("/", "layout");
  redirect(String(form.get("back") ?? "/"));
}

export async function removeTrack(form: FormData) {
  const id = Number(form.get("id"));
  if (form.get("confirm") !== "yes") return;
  deleteProfile(id);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Write (or rewrite) the track's resume as a PDF from its profile. */
export async function makeResume(prev: ActionState): Promise<ActionState> {
  void prev;
  const p = getProfile();
  if (!p) return { ok: false, message: "Make a profile first." };
  try {
    const file = await resumePdf(p.data);
    saveProfile(p.data, file);
  } catch (e) {
    return { ok: false, message: `Couldn't make the PDF: ${(e as Error).message.split("\n")[0]}` };
  }
  revalidatePath("/profile");
  return { ok: true, message: "Resume made from your profile. Download it to check it." };
}

export async function addCompany(_: ActionState, form: FormData): Promise<ActionState> {
  const name = String(form.get("company") ?? "").trim();
  if (name.length < 2) return { ok: false, message: "Type a company name." };
  const url = String(form.get("careers") ?? "").trim();
  if (url && !/^https?:\/\/\S+$/.test(url)) return { ok: false, message: "The careers page should be a web address starting with https://" };
  addCompanySource(name, url || null);
  revalidatePath("/sources");
  return { ok: true, message: `Added ${name}. It's checked on the next search.` };
}

// ---------- saved answers ----------

export async function editSavedAnswer(form: FormData) {
  const key = String(form.get("key") ?? "");
  if (form.get("delete")) deleteSavedAnswer(key);
  else updateSavedAnswer(key, String(form.get("value") ?? ""));
  revalidatePath("/profile");
}

// ---------- email ----------

export async function checkEmailNow(prev: ActionState): Promise<ActionState> {
  void prev;
  if (!emailAccount()) return { ok: false, message: "Connect your email first (see the steps above)." };
  if (!hasApiKey()) return { ok: false, message: "Add ANTHROPIC_API_KEY to your .env file first." };
  const r = await checkInbox();
  revalidatePath("/", "layout");
  if (r.error) return { ok: false, message: `Couldn't read your email: ${r.error}` };
  return {
    ok: true,
    message: `Read ${r.read} new email${r.read === 1 ? "" : "s"}: ${r.alerts} job alert${r.alerts === 1 ? "" : "s"} (${r.leadsAdded} jobs added), ${r.updates.length} application update${r.updates.length === 1 ? "" : "s"}${r.skippedSuspicious ? `, ${r.skippedSuspicious} suspicious skipped` : ""}.`,
  };
}

// ---------- applied ----------

export async function saveAppNotes(form: FormData) {
  const p = getProfile();
  if (!p) return;
  saveNotes(p.id, Number(form.get("jobId")), String(form.get("notes") ?? ""));
  revalidatePath(`/applied/${Number(form.get("jobId"))}`);
}

/** "Got it" on an email update on Home. */
export async function dismissEmailNews(form: FormData) {
  markEmailSeen(Number(form.get("id")));
  revalidatePath("/", "layout");
}

/** Delete a draft from Home or the Applied page, without leaving the page. */
export async function deleteDraft(form: FormData) {
  const p = getProfile();
  if (!p) return;
  getDb().prepare("DELETE FROM applications WHERE profile_id = ? AND job_id = ? AND status = 'drafted'").run(p.id, Number(form.get("jobId")));
  revalidatePath("/", "layout");
}

/** Scan email for applications sent before using the app. */
export async function startPastImport(form: FormData) {
  const days = Number(form.get("days"));
  if (!IMPORT_RANGES.some((r) => r.days === days)) return;
  if (!hasApiKey()) return;
  startEmailImport(days);
  revalidatePath("/applied");
}

// ---------- drafts started from the Jobs page ----------

/** "Start draft": write it in the background and keep the person on the Jobs page. */
export async function startDraft(form: FormData) {
  const p = getProfile();
  if (!p || !hasApiKey()) return;
  queueDraft(p.id, Number(form.get("jobId")));
  revalidatePath("/", "layout");
}

/** "Start drafts for these": every job shown that isn't drafted or applied to yet. */
export async function startDrafts(form: FormData) {
  const p = getProfile();
  if (!p || !hasApiKey()) return;
  const ids = String(form.get("jobIds") ?? "")
    .split(",")
    .map(Number)
    .filter((n) => n > 0)
    .slice(0, 25);
  for (const id of ids) queueDraft(p.id, id);
  revalidatePath("/", "layout");
}
