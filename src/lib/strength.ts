/**
 * Match strength: an honest High / Medium / Low instead of a made-up "chance" percentage.
 * It combines the fit score with deal breakers and how fresh the posting is (early applicants do better).
 */
export type Strength = "high" | "medium" | "low";

export function matchStrength(score: number | null, dealbreakers: number, postedAt: string | null, now = Date.now()): Strength | null {
  if (score == null) return null;
  let level: Strength = score >= 75 ? "high" : score >= 55 ? "medium" : "low";
  if (dealbreakers > 0) level = "low";
  const posted = postedAt ? Date.parse(postedAt.length === 10 ? `${postedAt}T00:00:00Z` : postedAt) : NaN;
  const days = Number.isNaN(posted) ? null : (now - posted) / 86_400_000;
  if (days != null && days > 21) level = level === "high" ? "medium" : "low";
  return level;
}

export const STRENGTH_LABEL: Record<Strength, string> = {
  high: "Strong match",
  medium: "Good match",
  low: "Long shot",
};
