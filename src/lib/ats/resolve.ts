import { companySlugs, detectAts } from "./detect";
import { fetchAtsJob, fetchBoard } from "./boards";
import type { AtsJob, AtsKind } from "./types";

export interface ListingLike {
  title: string;
  company: string;
  location: string | null;
  /** The "Apply on company website" link from the listing, if it had one. */
  externalApplyUrl: string | null;
  description: string | null;
}

export type ResolveResult =
  | { status: "resolved"; job: AtsJob; via: "apply_link" | "board_search" }
  | { status: "not_found" };

const SEARCH_ORDER: AtsKind[] = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"];

const STOP = new Set(["the", "a", "an", "of", "and", "for", "to", "in", "at", "-", "–", "|", "with"]);
const ABBR: Record<string, string> = { sr: "senior", jr: "junior", eng: "engineer", swe: "software engineer", ii: "2", iii: "3" };

export function normTitle(t: string): string[] {
  return t
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((w) => ABBR[w] ?? w)
    .join(" ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
}

export function titleSimilarity(a: string, b: string): number {
  const A = new Set(normTitle(a));
  const B = new Set(normTitle(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

const PLACE_ALIASES: [RegExp, string][] = [
  [/\b(sf|san francisco|bay area)\b/g, " sanfrancisco "],
  [/\b(nyc|new york city|new york|ny)\b/g, " newyork "],
  [/\b(la|los angeles)\b/g, " losangeles "],
  [/\b(dc|washington,? d\.?c\.?)\b/g, " washingtondc "],
  [/\b(chi|chicago)\b/g, " chicago "],
  [/\b(sea|seattle)\b/g, " seattle "],
  [/\b(atl|atlanta)\b/g, " atlanta "],
];
const GENERIC_PLACE = new Set(["united", "states", "usa", "us", "area", "metropolitan", "greater", "hybrid", "onsite", "office"]);

function placeWords(s: string): string[] {
  let t = ` ${s.toLowerCase()} `;
  for (const [re, canon] of PLACE_ALIASES) t = t.replace(re, canon);
  return t.split(/[^a-z]+/).filter((w) => w.length > 2 && !GENERIC_PLACE.has(w));
}

export function locationCompatible(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  if (/remote/i.test(a) || /remote/i.test(b)) return true;
  const wa = placeWords(a);
  const wb = new Set(placeWords(b));
  if (!wa.length || !wb.size) return true;
  return wa.some((w) => wb.has(w));
}

export function bestMatch(listing: ListingLike, jobs: AtsJob[]): AtsJob | null {
  let best: AtsJob | null = null;
  let bestScore = 0;
  for (const j of jobs) {
    let s = titleSimilarity(listing.title, j.title);
    if (!locationCompatible(listing.location, j.location)) s -= 0.3;
    if (s > bestScore) {
      best = j;
      bestScore = s;
    }
  }
  return bestScore >= 0.75 ? best : null;
}

export function sameCompany(a: string, b: string): boolean {
  const sa = companySlugs(a)[0] ?? "";
  const sb = companySlugs(b)[0] ?? "";
  return !!sa && !!sb && (sa === sb || sa.includes(sb) || sb.includes(sa));
}

/** Per-run cache so we fetch each company board once even if it has many listings. */
export type BoardCache = Map<string, Promise<AtsJob[] | null>>;

function cachedBoard(cache: BoardCache, ats: AtsKind, board: string) {
  const key = `${ats}:${board}`;
  let p = cache.get(key);
  if (!p) {
    p = fetchBoard(ats, board).catch(() => null);
    cache.set(key, p);
  }
  return p;
}

/**
 * Find the original posting on the company's own careers site.
 * 1. Follow the listing's external apply link when it has one.
 * 2. Otherwise look the company up on the public ATS boards and match by title and location.
 */
export async function resolveToCompanySite(listing: ListingLike, cache: BoardCache = new Map()): Promise<ResolveResult> {
  if (listing.externalApplyUrl) {
    const ref = detectAts(listing.externalApplyUrl);
    if (ref.ats !== "other" && ref.board && ref.jobId) {
      const job = await fetchAtsJob(ref.ats, ref.board, ref.jobId).catch(() => null);
      if (job) return { status: "resolved", job: { ...job, company: listing.company || job.company }, via: "apply_link" };
    }
    // A company careers page we can't parse: still the right place to apply.
    return {
      status: "resolved",
      via: "apply_link",
      job: {
        ats: ref.ats,
        board: ref.board,
        jobId: ref.jobId,
        company: listing.company,
        title: listing.title,
        location: listing.location,
        remote: listing.location ? /remote/i.test(listing.location) : null,
        salary: null,
        description: listing.description,
        applyUrl: listing.externalApplyUrl,
        postedAt: null,
      },
    };
  }

  for (const slug of companySlugs(listing.company)) {
    for (const ats of SEARCH_ORDER) {
      const jobs = await cachedBoard(cache, ats, slug);
      if (!jobs?.length) continue;
      // Boards that report a company name must agree with the listing's company (slug collisions happen).
      if (jobs[0].company !== slug && !sameCompany(listing.company, jobs[0].company)) continue;
      const m = bestMatch(listing, jobs);
      if (m) return { status: "resolved", via: "board_search", job: { ...m, company: listing.company } };
    }
  }
  return { status: "not_found" };
}
