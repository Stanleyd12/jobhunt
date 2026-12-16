import "server-only";
import { z } from "zod";
import { structured } from "./claude";
import type { Profile } from "./profile";

export const MatchSchema = z.object({
  score: z.number().describe("0-100. 80+ strong fit, 60-79 worth applying, below 50 poor fit"),
  summary: z.string().describe("One sentence on why this job does or doesn't fit"),
  reasons: z.array(z.string()).describe("Up to 4 concrete matches between the job and the profile"),
  gaps: z.array(z.string()).describe("Up to 4 requirements the profile doesn't clearly meet"),
  dealbreakers: z.array(z.string()).describe("Any of the user's deal breakers this job hits; empty if none"),
});
export type Match = z.infer<typeof MatchSchema>;

const SYSTEM = `You screen job postings for one job seeker. Be honest and specific: you are saving them from
wasting applications, not cheerleading. Judge on skills, seniority, domain, location/remote and salary against
their stated targets. Industry matters too: raise the score for companies in their preferred industries or that
connect to their interests, and lower it for industries they want to avoid, even when the skills fit.
Locations are hard limits unless the job is fully remote. If the posting hits a deal breaker, list it and keep
the score under 40.
Quote requirements from the posting when naming gaps.`;

export interface JobForMatch {
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  salary: string | null;
  description: string | null;
}

export function matchPrompt(p: Profile, j: JobForMatch): string {
  const profile = {
    headline: p.headline,
    years_experience: p.years_experience,
    skills: p.skills,
    recent_roles: p.experience.slice(0, 4).map((e) => `${e.title} at ${e.company} (${e.start} to ${e.end})`),
    education: p.education.map((e) => `${e.degree} ${e.field}, ${e.school}`),
    targets: p.targets,
  };
  return `<profile>\n${JSON.stringify(profile, null, 2)}\n</profile>

<job>
Company: ${j.company}
Title: ${j.title}
Location: ${j.location ?? "not stated"}${j.remote ? " (remote)" : ""}
Salary: ${j.salary ?? "not stated"}

${(j.description ?? "No description available.").slice(0, 20000)}
</job>`;
}

export async function scoreJob(profile: Profile, job: JobForMatch): Promise<Match> {
  const m = await structured(MatchSchema, {
    system: SYSTEM,
    content: matchPrompt(profile, job),
    effort: "low",
    maxTokens: 4000,
  });
  return { ...m, score: Math.max(0, Math.min(100, Math.round(m.score))) };
}
