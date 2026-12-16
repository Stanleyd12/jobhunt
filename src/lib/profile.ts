import "server-only";
import { z } from "zod";
import mammoth from "mammoth";
import type Anthropic from "@anthropic-ai/sdk";
import { getDb, parseJson } from "./db";
import { structured } from "./claude";

export const ProfileSchema = z.object({
  track: z
    .string()
    .describe("Short name for this career track, 2-5 words, e.g. 'Software engineer, music tech' or 'Photographer'"),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  location: z.string().describe("City, state/region, country as written on the resume"),
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  headline: z.string().describe("One line, e.g. 'Backend engineer, 4 years, Python and Java'"),
  summary: z.string().describe("3-4 sentence professional summary written from the resume"),
  years_experience: z.number(),
  skills: z.array(z.string()),
  experience: z.array(
    z.object({
      company: z.string(),
      title: z.string(),
      location: z.string(),
      start: z.string(),
      end: z.string().describe("'Present' if current"),
      highlights: z.array(z.string()),
    }),
  ),
  education: z.array(
    z.object({ school: z.string(), degree: z.string(), field: z.string(), start: z.string(), end: z.string() }),
  ),
  // Preferences: inferred as a starting point, then edited by the user.
  targets: z.object({
    roles: z.array(z.string()).describe("Job titles to search for"),
    seniority: z.string(),
    locations: z.array(z.string()),
    remote: z.enum(["remote_only", "remote_or_hybrid", "any", "onsite_only"]),
    min_salary: z.number().describe("Annual, in local currency. 0 if unknown"),
    industries_preferred: z.array(z.string()).describe("Industries or domains to favour. Empty unless stated"),
    industries_avoid: z.array(z.string()).describe("Industries to steer away from. Empty unless stated"),
    interests: z.array(z.string()).describe("Personal interests that could make a job a better fit. Empty unless stated"),
    must_haves: z.array(z.string()),
    deal_breakers: z.array(z.string()),
    work_authorization: z.string().describe("Empty if not stated"),
  }),
});

export type Profile = z.infer<typeof ProfileSchema>;

const PARSE_SYSTEM = `You build a structured job-seeker profile from a resume, from what the person tells you, or both.
Copy resume facts exactly as written. Do not invent employers, dates, degrees or skills.
When there is no resume, take experience, skills and education only from what the person said; leave the rest empty.
Use an empty string, 0 or an empty list when nothing says.
For targets, infer sensible starting values from the most recent roles (the user will edit them):
roles = 3-6 titles they'd realistically apply for next; locations = their current city plus "Remote".
When the person says what they want, follow it closely: put industries and interests they mention in
industries_preferred / interests, industries they want to leave in industries_avoid, places they exclude in
deal_breakers, a salary floor in min_salary, and pick roles that use their real skills in the industries they want.
Name the track after the kind of work they're going for.`;

export type ResumeFile = { name: string; type: string; bytes: Buffer };

async function resumeBlocks(file: ResumeFile): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const lower = file.name.toLowerCase();
  if (file.type === "application/pdf" || lower.endsWith(".pdf")) {
    return [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.bytes.toString("base64") } },
      { type: "text", text: "That is their resume." },
    ];
  }
  if (lower.endsWith(".docx")) {
    const { value } = await mammoth.extractRawText({ buffer: file.bytes });
    return [{ type: "text", text: `Their resume:\n\n${value}` }];
  }
  return [{ type: "text", text: `Their resume:\n\n${file.bytes.toString("utf8")}` }];
}

/** Build a profile from a resume, from the person's own words (typed or spoken), or both. */
export async function buildProfile(input: { resume?: ResumeFile | null; about?: string }): Promise<Profile> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = input.resume ? await resumeBlocks(input.resume) : [];
  const about = input.about?.trim();
  if (about) {
    content.push({
      type: "text",
      text: `In their own words (typed or spoken, so expect loose phrasing), about themselves and what they want next. Use this for targets; it overrides anything inferred from a resume:\n<in_their_words>\n${about}\n</in_their_words>`,
    });
  }
  if (!content.length) throw new Error("Tell me about yourself or add a resume.");
  content.push({ type: "text", text: "Build the profile." });
  return structured(ProfileSchema, { system: PARSE_SYSTEM, content, effort: about ? "medium" : "low" });
}

/** Kept for callers that pass a resume plus optional preferences. */
export async function parseResume(file: ResumeFile, preferences?: string): Promise<Profile> {
  return buildProfile({ resume: file, about: preferences });
}

export interface ProfileRow {
  id: number;
  data: Profile;
  resumeFilename: string | null;
  /** Goes up by one each time the person changes what they're looking for. Matches remember the version they were scored on. */
  prefs: number;
}

function rowToProfile(row: { id: number; data: string; resume_filename: string | null; prefs?: number }): ProfileRow {
  const data = parseJson<Profile>(row.data, null as unknown as Profile);
  // Profiles saved before tracks existed have no track name.
  if (data && !data.track) data.track = data.headline || "My job search";
  return { id: row.id, data, resumeFilename: row.resume_filename, prefs: Number(row.prefs ?? 0) };
}

/** Background runs pin the track they started for, so switching tracks mid-run doesn't mix them up. */
const g = globalThis as unknown as { __jobhuntPinnedProfile?: number | null };
export function pinProfile(id: number | null) {
  g.__jobhuntPinnedProfile = id;
}
export function pinnedProfileId(): number | null {
  return g.__jobhuntPinnedProfile ?? null;
}

export function activeProfileId(): number | null {
  const db = getDb();
  const set = db.prepare("SELECT value FROM settings WHERE key = 'active_profile'").get() as { value: string } | undefined;
  if (set && db.prepare("SELECT 1 FROM profiles WHERE id = ?").get(Number(set.value))) return Number(set.value);
  const first = db.prepare("SELECT id FROM profiles ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  return first?.id ?? null;
}

export function setActiveProfile(id: number) {
  getDb().prepare("INSERT INTO settings (key, value) VALUES ('active_profile', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(id));
}

/** The open career track, or a specific one by id. */
export function getProfile(id?: number | null): ProfileRow | null {
  const want = id ?? activeProfileId();
  if (want == null) return null;
  const row = getDb().prepare("SELECT id, data, resume_filename, prefs FROM profiles WHERE id = ?").get(want) as
    | { id: number; data: string; resume_filename: string | null; prefs: number }
    | undefined;
  return row ? rowToProfile(row) : null;
}

export function listProfiles(): ProfileRow[] {
  const rows = getDb().prepare("SELECT id, data, resume_filename, prefs FROM profiles ORDER BY id").all() as {
    prefs: number;
    id: number;
    data: string;
    resume_filename: string | null;
  }[];
  return rows.map(rowToProfile);
}

/** Update a track (the open one by default). */
export function saveProfile(data: Profile, resume?: { name: string; type: string; bytes: Buffer }, id?: number): number {
  const db = getDb();
  const existing = getProfile(id);
  if (!existing) return createProfile(data, resume);
  // New targets mean earlier match scores are out of date: they get rechecked on the next search.
  if (JSON.stringify(existing.data.targets) !== JSON.stringify(data.targets)) {
    db.prepare("UPDATE profiles SET prefs = prefs + 1 WHERE id = ?").run(existing.id);
  }
  if (resume) {
    db.prepare(
      "UPDATE profiles SET data = ?, resume_filename = ?, resume_mime = ?, resume_blob = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(JSON.stringify(data), resume.name, resume.type, resume.bytes, existing.id);
  } else {
    db.prepare("UPDATE profiles SET data = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(data), existing.id);
  }
  return existing.id;
}

/** Add a new career track and make it the open one. */
export function createProfile(data: Profile, resume?: { name: string; type: string; bytes: Buffer }): number {
  const res = getDb()
    .prepare("INSERT INTO profiles (data, resume_filename, resume_mime, resume_blob) VALUES (?, ?, ?, ?)")
    .run(JSON.stringify(data), resume?.name ?? null, resume?.type ?? null, resume?.bytes ?? null);
  const id = Number(res.lastInsertRowid);
  setActiveProfile(id);
  return id;
}

export function deleteProfile(id: number) {
  const db = getDb();
  db.prepare("DELETE FROM matches WHERE profile_id = ?").run(id);
  db.prepare("DELETE FROM applications WHERE profile_id = ?").run(id);
  db.prepare("DELETE FROM sources WHERE profile_id = ?").run(id);
  db.prepare("DELETE FROM profiles WHERE id = ?").run(id);
}

export function getResumeFile(profileId: number): { name: string; type: string; bytes: Buffer } | null {
  const row = getDb()
    .prepare("SELECT resume_filename, resume_mime, resume_blob FROM profiles WHERE id = ?")
    .get(profileId) as { resume_filename: string; resume_mime: string; resume_blob: Uint8Array } | undefined;
  if (!row?.resume_blob) return null;
  return { name: row.resume_filename, type: row.resume_mime, bytes: Buffer.from(row.resume_blob) };
}

const REFINE_SYSTEM = `You update a job seeker's search targets from what they say they want, in their own words.
Follow their words closely: industries and interests they mention go in industries_preferred / interests,
industries they want to leave go in industries_avoid, places they exclude go in deal_breakers, a salary floor goes
in min_salary (a yearly number in USD), and roles must use their real skills in the industries they want.
Keep any current target their words don't change.`;

/** Rewrite targets from a short "what I want" note, without re-reading the resume. */
export async function refineTargets(profile: Profile, wants: string): Promise<Profile["targets"]> {
  const background = {
    headline: profile.headline,
    summary: profile.summary,
    skills: profile.skills,
    current_targets: profile.targets,
  };
  return structured(ProfileSchema.shape.targets, {
    system: REFINE_SYSTEM,
    content: [
      {
        type: "text",
        text: `<profile>\n${JSON.stringify(background, null, 2)}\n</profile>\n<what_they_want>\n${wants.trim()}\n</what_they_want>`,
      },
    ],
    effort: "medium",
  });
}
