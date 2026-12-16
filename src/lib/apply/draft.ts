import "server-only";
import { z } from "zod";
import { structured } from "../claude";
import type { Profile } from "../profile";
import type { FormField } from "./form";
import { recallAnswers, type SavedAnswer } from "./memory";

export const DraftSchema = z.object({
  answers: z.array(
    z.object({
      index: z.number().describe("The field's index from the list"),
      value: z.string().describe("The answer. For a select, radio or combobox: exactly one of the options. Empty to leave blank"),
      values: z.array(z.string()).describe("Checkbox groups only: the options to tick. Otherwise empty"),
      source: z.enum(["profile", "saved", "written", "default", "ask_user"]),
      note: z.string().describe("Short reason, shown to the user. Empty if obvious"),
    }),
  ),
});

export interface DraftAnswer {
  field: FormField;
  value: string;
  values: string[];
  source: "profile" | "saved" | "written" | "default" | "ask_user" | "resume" | "user";
  /** When it came from a saved answer: that answer's key. */
  savedKey?: string;
  note: string;
}

const SYSTEM = `You fill in a job application form for one applicant, as a draft they will review before anything is sent.

Rules:
- Use only facts from the applicant's profile. Never invent experience, employers, dates, degrees, numbers or links.
- Factual questions (name, contact, links, location, years of experience) come from the profile: source "profile".
- Open questions ("Why do you want to work here?", cover letter, "Tell us about...") get a specific, honest answer in the
  applicant's voice that connects their real experience to this job and company: source "written". 80-180 words unless
  the question asks otherwise. Plain, confident, no clichés, no "I am excited to apply", no em-dashes.
- Voluntary demographic or EEO questions (gender, race, veteran, disability): choose the "decline to answer" style option
  when there is one, source "default".
- Questions you can't answer from the profile (work authorization or sponsorship when not stated, salary expectations,
  start date, relocation, legal attestations, references): leave value empty and use source "ask_user", unless the
  profile clearly answers it. Salary: use the profile's minimum salary when it is set.
- The applicant's saved answers are things they typed on earlier applications. When a question asks the same thing
  in other words, reuse that answer (adapted to this form's options): source "saved".
- For select, radio and combobox fields, value must be copied exactly from the options.
- Return one answer per field index you were given.`;

export function draftPrompt(
  profile: Profile,
  job: { company: string; title: string; description: string | null },
  fields: FormField[],
  saved: SavedAnswer[] = [],
) {
  const list = fields.map((f, i) => ({
    index: i,
    label: f.label,
    type: f.type,
    required: f.required,
    ...(f.options?.length ? { options: f.options.slice(0, 80) } : {}),
    ...(f.description ? { help: f.description } : {}),
  }));
  return `<applicant_profile>
${JSON.stringify(profile, null, 2)}
</applicant_profile>

<job>
Company: ${job.company}
Title: ${job.title}

${(job.description ?? "").slice(0, 15000)}
</job>

${saved.length ? `<saved_answers>\n${JSON.stringify(saved.slice(0, 60).map((a) => ({ question: a.label, answer: a.values.length ? a.values : a.value })), null, 2)}\n</saved_answers>\n\n` : ""}<form_fields>
${JSON.stringify(list, null, 2)}
</form_fields>`;
}

const isResumeField = (f: FormField) => f.type === "file" && /resume|cv|curriculum/i.test(f.label);

export async function draftAnswers(
  profile: Profile,
  job: { company: string; title: string; description: string | null },
  fields: FormField[],
  saved: SavedAnswer[] = [],
): Promise<DraftAnswer[]> {
  // Same question as one the applicant already answered: reuse their answer without asking Claude.
  const recalled = recallAnswers(fields, saved);
  // Files are handled by the app, not Claude: the resume is attached, other uploads are left to the user.
  const askable = fields.map((f, i) => ({ f, i })).filter(({ f, i }) => f.type !== "file" && !recalled.has(i));
  const result = askable.length
    ? await structured(DraftSchema, {
        system: SYSTEM,
        content: draftPrompt(profile, job, askable.map(({ f }) => f), saved),
        effort: "medium",
      })
    : { answers: [] };

  const byIndex = new Map(result.answers.map((a) => [a.index, a]));
  return fields.map((field, i) => {
    if (field.type === "file") {
      return isResumeField(field)
        ? { field, value: "", values: [], source: "resume" as const, note: "Your uploaded resume" }
        : { field, value: "", values: [], source: field.required ? ("ask_user" as const) : ("default" as const), note: "Upload it yourself if you want to include one" };
    }
    const r = recalled.get(i);
    if (r) return { field, value: r.value, values: r.values, source: "saved" as const, note: "", savedKey: r.key };
    const k = askable.findIndex((a) => a.i === i);
    const a = byIndex.get(k);
    if (!a) return { field, value: "", values: [], source: "ask_user" as const, note: "No draft" };
    // Keep choices honest: a value that isn't one of the options becomes a question for the user.
    if (field.options?.length && ["select", "radio", "combobox"].includes(field.type) && a.value && !field.options.includes(a.value)) {
      return { field, value: "", values: [], source: "ask_user" as const, note: `Suggested "${a.value}", which isn't an option` };
    }
    return { field, value: a.value, values: a.values.filter((v) => field.options?.includes(v)), source: a.source, note: a.note };
  });
}
