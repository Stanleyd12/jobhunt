import "server-only";
import { z } from "zod";
import mammoth from "mammoth";
import type Anthropic from "@anthropic-ai/sdk";
import { getDb, parseJson } from "./db";
import { structured } from "./claude";

export const ProfileSchema = z.object({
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

const PARSE_SYSTEM = `You turn a resume into a structured job-seeker profile.
Copy facts exactly as written. Do not invent employers, dates, degrees or skills.
Use an empty string or empty list when the resume doesn't say.
For targets, infer sensible starting values from the most recent roles (the user will edit them):
roles = 3-6 titles they'd realistically apply for next; locations = their current city plus "Remote".
When the applicant says what they want, follow it closely: put industries and interests they mention in
industries_preferred / interests, industries they want to leave in industries_avoid, places they exclude in
deal_breakers, and pick roles that use their real skills in the industries they want.`;

export async function parseResume(
  file: { name: string; type: string; bytes: Buffer },
  preferences?: string,
): Promise<Profile> {
  let content: Anthropic.Beta.BetaContentBlockParam[];
  const lower = file.name.toLowerCase();
  if (file.type === "application/pdf" || lower.endsWith(".pdf")) {
    content = [
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: file.bytes.toString("base64") },
      },
      { type: "text", text: "Extract the profile from this resume." },
    ];
  } else if (lower.endsWith(".docx")) {
    const { value } = await mammoth.extractRawText({ buffer: file.bytes });
    content = [{ type: "text", text: `Resume:\n\n${value}\n\nExtract the profile from this resume.` }];
  } else {
    content = [{ type: "text", text: `Resume:\n\n${file.bytes.toString("utf8")}\n\nExtract the profile.` }];
  }
  if (preferences?.trim()) {
    content.push({
      type: "text",
      text: `The applicant also said, in their own words, what they want next. Use this for targets; it overrides anything inferred from the resume:\n<what_they_want>\n${preferences.trim()}\n</what_they_want>`,
    });
  }
  return structured(ProfileSchema, { system: PARSE_SYSTEM, content, effort: preferences?.trim() ? "medium" : "low" });
}

/** v1 runs one profile per local install. The schema keeps profile_id everywhere for multi-user later. */
export function getProfile(): { id: number; data: Profile; resumeFilename: string | null } | null {
  const row = getDb().prepare("SELECT id, data, resume_filename FROM profiles ORDER BY id LIMIT 1").get() as
    | { id: number; data: string; resume_filename: string | null }
    | undefined;
  if (!row) return null;
  return { id: row.id, data: parseJson<Profile>(row.data, null as unknown as Profile), resumeFilename: row.resume_filename };
}

export function saveProfile(data: Profile, resume?: { name: string; type: string; bytes: Buffer }): number {
  const db = getDb();
  const existing = getProfile();
  if (existing) {
    if (resume) {
      db.prepare(
        "UPDATE profiles SET data = ?, resume_filename = ?, resume_mime = ?, resume_blob = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(JSON.stringify(data), resume.name, resume.type, resume.bytes, existing.id);
    } else {
      db.prepare("UPDATE profiles SET data = ?, updated_at = datetime('now') WHERE id = ?").run(
        JSON.stringify(data),
        existing.id,
      );
    }
    return existing.id;
  }
  const res = db
    .prepare("INSERT INTO profiles (data, resume_filename, resume_mime, resume_blob) VALUES (?, ?, ?, ?)")
    .run(JSON.stringify(data), resume?.name ?? null, resume?.type ?? null, resume?.bytes ?? null);
  return Number(res.lastInsertRowid);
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
