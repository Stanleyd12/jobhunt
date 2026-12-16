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

/**
 * Why a job got its label, in plain words: the fit score band, then anything that pulled it down.
 * Shown on every job so "Long shot" is never a mystery.
 */
export function explainMatch(m: { score: number | null; dealbreakers: string[]; gaps: string[]; reasons: string[]; age: number | null }): string[] {
  if (m.score == null) return [];
  const lines: string[] = [];
  const band = m.score >= 75 ? "strong" : m.score >= 55 ? "good" : "weak";
  lines.push(`Fit ${m.score} out of 100: a ${band} overlap between the posting and your profile.`);
  if (m.dealbreakers.length) lines.push(`Hits a deal breaker: ${m.dealbreakers[0]}. That alone makes it a long shot.`);
  if (m.age != null && m.age > 21) lines.push(`Posted ${Math.floor(m.age)} days ago. Older postings get fewer replies, so it's marked down one level.`);
  if (band !== "strong" && m.gaps[0]) lines.push(`Biggest gap: ${m.gaps[0]}`);
  if (band === "strong" && m.reasons[0]) lines.push(`Best reason: ${m.reasons[0]}`);
  return lines;
}
