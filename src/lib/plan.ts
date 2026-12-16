import "server-only";
import { z } from "zod";
import { structured } from "./claude";
import type { Profile } from "./profile";
import type { LinkedInCard, LinkedInSearch } from "./sources/linkedin";

const SearchPlanSchema = z.object({
  searches: z.array(
    z.object({
      keywords: z.string().describe("What to type in LinkedIn's job search box: a job title, optionally with one domain word"),
      location: z.string().describe("A city/metro as LinkedIn understands it (e.g. 'Tampa, Florida', 'New York, United States'), or 'United States' for remote"),
      workplace: z.enum(["remote", "hybrid", "onsite", ""]).describe("'' for any"),
    }),
  ),
});

const PLAN_SYSTEM = `You plan LinkedIn job searches for one job seeker. LinkedIn search is literal, so use short, common job titles
people actually post (e.g. "Software Engineer", "Backend Engineer", "Audio Software Engineer"), optionally with one domain
word ("Python", "music", "audio", "streaming"). Cover their target roles across their locations, and use remote searches
(location "United States", workplace "remote") when they accept remote. Lean toward the industries they want: include a
few searches with a domain word for those industries. Return 4 to 8 searches, no near-duplicates.`;

export async function planSearches(profile: Profile): Promise<LinkedInSearch[]> {
  const brief = {
    headline: profile.headline,
    skills: profile.skills.slice(0, 25),
    recent_titles: profile.experience.slice(0, 3).map((e) => e.title),
    lives_in: profile.location,
    targets: profile.targets,
  };
  const { searches } = await structured(SearchPlanSchema, {
    system: PLAN_SYSTEM,
    content: JSON.stringify(brief, null, 2),
    effort: "low",
    maxTokens: 4000,
  });
  const seen = new Set<string>();
  return searches
    .filter((s) => s.keywords.trim())
    .filter((s) => {
      const k = `${s.keywords.toLowerCase()}|${s.location.toLowerCase()}|${s.workplace}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 8)
    .map((s) => ({ keywords: s.keywords.trim(), location: s.location.trim(), workplace: s.workplace, maxPages: 2 }));
}

const ScreenSchema = z.object({ keep: z.array(z.number()).describe("Indexes of listings worth a closer look") });

const SCREEN_SYSTEM = `You do a quick first pass over job search results for one job seeker, from title, company and location only.
Keep anything plausibly worth a closer look. Drop clear mismatches: wrong field, far too junior or senior, a location they
exclude (unless remote), or an industry they want to avoid when the company name makes that obvious.`;

/** Cheap first pass so we only open postings that could fit. */
export async function screenCards<T extends Pick<LinkedInCard, "title" | "company" | "location">>(profile: Profile, cards: T[]): Promise<T[]> {
  if (cards.length === 0) return [];
  const list = cards.map((c, i) => `${i}. ${c.title} | ${c.company} | ${c.location ?? ""}`).join("\n");
  const { keep } = await structured(ScreenSchema, {
    system: SCREEN_SYSTEM,
    content: `<seeker>\n${JSON.stringify({ headline: profile.headline, years: profile.years_experience, targets: profile.targets })}\n</seeker>\n\n<results>\n${list}\n</results>`,
    effort: "low",
    maxTokens: 4000,
  });
  const set = new Set(keep);
  return cards.filter((_, i) => set.has(i));
}
