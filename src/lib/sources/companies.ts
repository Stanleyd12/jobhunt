import "server-only";
import { z } from "zod";
import { structured } from "../claude";
import { getDb } from "../db";
import type { Profile } from "../profile";
import { companySlugs } from "../ats/detect";
import { fetchBoard } from "../ats/boards";
import { sameCompany } from "../ats/resolve";
import type { AtsJob, AtsKind } from "../ats/types";

/**
 * Jobs straight from company career boards (Greenhouse, Lever, Ashby, Workable, SmartRecruiters).
 * These boards have open, public APIs, don't rate-limit like LinkedIn, and every job found here
 * can use Quick apply because we know exactly which form it uses.
 */

export const BOARD_ATS: AtsKind[] = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"];

const CompaniesSchema = z.object({
  companies: z.array(
    z.object({
      name: z.string(),
      why: z.string().describe("A few words on why it fits"),
      ats: z.enum(["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "unknown"]).describe("Its applicant tracking system if you know it"),
      board: z.string().describe("Its board slug on that system if you know it (e.g. 'spotify' in jobs.lever.co/spotify), else ''"),
      careers_url: z
        .string()
        .describe("The address of its careers job search if you know it (e.g. https://jpmc.wd5.myworkdayjobs.com/en-US/External or https://careers.example.com/jobs), else ''"),
    }),
  ),
});

const COMPANIES_SYSTEM = `You suggest companies for one job seeker to check for openings.
Pick real companies that hire for their target roles and fit the industries they want, avoiding industries they want to leave.
Favour companies that hire remotely or in their locations. Include the big, well-known employers in those industries
(they post on their own careers sites first), plus smaller, growing ones.
Many tech companies post jobs on Greenhouse, Lever, Ashby, Workable or SmartRecruiters; give the system and board slug
only when you are fairly sure. Big companies often use Workday, Oracle or their own careers site: give careers_url when you
know it. Return 35 to 50 companies, no duplicates.`;

export interface CompanyPick {
  name: string;
  why: string;
  ats: AtsKind | null;
  board: string | null;
  careersUrl: string | null;
}

export async function suggestCompanies(profile: Profile): Promise<CompanyPick[]> {
  const brief = {
    headline: profile.headline,
    skills: profile.skills.slice(0, 25),
    years_experience: profile.years_experience,
    targets: profile.targets,
  };
  const { companies } = await structured(CompaniesSchema, {
    system: COMPANIES_SYSTEM,
    content: JSON.stringify(brief, null, 2),
    effort: "low",
    maxTokens: 6000,
  });
  const seen = new Set<string>();
  return companies
    .filter((c) => c.name.trim() && !seen.has(c.name.toLowerCase()) && seen.add(c.name.toLowerCase()))
    .slice(0, 50)
    .map((c) => ({
      name: c.name.trim(),
      why: c.why,
      ats: c.ats === "unknown" ? null : c.ats,
      board: c.board.trim() || null,
      careersUrl: /^https?:\/\//.test((c.careers_url ?? "").trim()) ? c.careers_url.trim() : null,
    }));
}

const keyOf = (company: string) => company.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Find which public board a company uses. Remembered in company_boards so each company is looked up once
 * (a miss is retried after 30 days). Returns the board's jobs, or null when it has no public board.
 */
export async function findCompanyBoard(c: { name: string; ats?: AtsKind | null; board?: string | null }): Promise<{
  ats: AtsKind;
  board: string;
  jobs: AtsJob[];
} | null> {
  const db = getDb();
  const key = keyOf(c.name);
  const known = db
    .prepare("SELECT ats, board, checked_at FROM company_boards WHERE key = ?")
    .get(key) as { ats: string | null; board: string | null; checked_at: string } | undefined;

  const tries: [AtsKind, string][] = [];
  if (known?.ats && known.board) tries.push([known.ats as AtsKind, known.board]);
  else if (known && Date.now() - Date.parse(known.checked_at.replace(" ", "T") + "Z") < 30 * 86_400_000) return null;
  else {
    if (c.ats && c.board) tries.push([c.ats, c.board]);
    for (const slug of companySlugs(c.name)) for (const ats of BOARD_ATS) tries.push([ats, slug]);
  }

  for (const [ats, board] of tries) {
    const jobs = await fetchBoard(ats, board).catch(() => null);
    if (!jobs) continue;
    // Slugs collide across companies; when the board names its company, it must agree.
    if (jobs.length && jobs[0].company !== board && !sameCompany(c.name, jobs[0].company)) continue;
    db.prepare(
      `INSERT INTO company_boards (key, company, ats, board) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET ats = excluded.ats, board = excluded.board, checked_at = datetime('now')`,
    ).run(key, c.name, ats, board);
    return { ats, board, jobs: jobs.map((j) => ({ ...j, company: c.name })) };
  }
  db.prepare(
    `INSERT INTO company_boards (key, company, ats, board) VALUES (?, ?, NULL, NULL)
     ON CONFLICT (key) DO UPDATE SET ats = NULL, board = NULL, checked_at = datetime('now')`,
  ).run(key, c.name);
  return null;
}
