import * as cheerio from "cheerio";
import { getText } from "../http";

/**
 * LinkedIn, read the way a logged-out visitor sees it.
 *
 * - Never signs in and never sends the user's cookies, so their account can't be flagged.
 * - Low volume: the http layer keeps at least ~4s between LinkedIn requests, and each
 *   saved search reads at most a few pages of the last 24 hours.
 * - LinkedIn's terms don't allow automated access, so this can be throttled or break when
 *   their pages change. Alert emails (parseAlertEmail) are the backup path.
 */

export interface LinkedInSearch {
  keywords: string;
  location: string;
  /** "remote" | "hybrid" | "onsite" | "" for any */
  workplace?: string;
  /** Seconds back to look, default one day. */
  postedWithin?: number;
  maxPages?: number;
}

export interface LinkedInCard {
  jobId: string;
  title: string;
  company: string;
  location: string | null;
  postedAt: string | null;
  url: string;
}

export interface LinkedInPosting extends LinkedInCard {
  description: string | null;
  /** The "Apply on company website" target when LinkedIn exposes it (it usually doesn't to logged-out visitors). */
  externalApplyUrl: string | null;
  /** offsite = applies on the company's site; easy_apply = LinkedIn's own form only. */
  applyType: "offsite" | "easy_apply" | "unknown";
  criteria: Record<string, string>;
}

const BASE = "https://www.linkedin.com/jobs-guest/jobs/api";
const WORKPLACE: Record<string, string> = { onsite: "1", remote: "2", hybrid: "3" };
const PAGE_SIZE = 10;

export function searchUrl(s: LinkedInSearch, start: number): string {
  const p = new URLSearchParams({
    keywords: s.keywords,
    location: s.location,
    f_TPR: `r${s.postedWithin ?? 86400}`,
    sortBy: "DD",
    start: String(start),
  });
  if (s.workplace && WORKPLACE[s.workplace]) p.set("f_WT", WORKPLACE[s.workplace]);
  return `${BASE}/seeMoreJobPostings/search?${p}`;
}

export function parseSearchHtml(html: string): LinkedInCard[] {
  const $ = cheerio.load(html);
  const out: LinkedInCard[] = [];
  $("[data-entity-urn*='jobPosting']").each((_, el) => {
    const card = $(el);
    const urn = card.attr("data-entity-urn") ?? "";
    const jobId = urn.split(":").pop() ?? "";
    if (!/^\d+$/.test(jobId)) return;
    const title = card.find(".base-search-card__title").text().trim();
    const company = card.find(".base-search-card__subtitle").text().trim();
    if (!title || !company) return;
    out.push({
      jobId,
      title,
      company,
      location: card.find(".job-search-card__location").text().trim() || null,
      postedAt: card.find("time").attr("datetime") ?? null,
      url: `https://www.linkedin.com/jobs/view/${jobId}`,
    });
  });
  return out;
}

export function parsePostingHtml(jobId: string, html: string): LinkedInPosting {
  const $ = cheerio.load(html);
  const criteria: Record<string, string> = {};
  $(".description__job-criteria-item").each((_, el) => {
    const k = $(el).find(".description__job-criteria-subheader").text().trim();
    const v = $(el).find(".description__job-criteria-text").text().trim();
    if (k) criteria[k] = v;
  });
  const descEl = $(".show-more-less-html__markup").first();
  descEl.find("br").replaceWith("\n");
  descEl.find("p, li").each((_, el) => {
    $(el).append("\n");
  });
  return {
    jobId,
    title: $(".top-card-layout__title, .topcard__title").first().text().trim(),
    company: $(".topcard__org-name-link, .topcard__flavor a").first().text().trim(),
    location: $(".topcard__flavor--bullet").first().text().trim() || null,
    postedAt: null,
    url: `https://www.linkedin.com/jobs/view/${jobId}`,
    description: descEl.text().replace(/\n{3,}/g, "\n\n").trim() || null,
    externalApplyUrl: extractExternalApplyUrl(html),
    applyType: detectApplyType(html),
    criteria,
  };
}

export function detectApplyType(html: string): LinkedInPosting["applyType"] {
  if (/apply-link-offsite|offsite-apply-icon|id="applyUrl"/i.test(html)) return "offsite";
  if (/apply-link-onsite|apply-link-simple|easy-apply|onsite-apply/i.test(html)) return "easy_apply";
  return "unknown";
}

/**
 * Offsite listings carry the company link inside a hidden <code id="applyUrl"> comment,
 * wrapped in a LinkedIn redirect: .../externalApply/{id}?url=<encoded target>&urlHash=...
 */
export function extractExternalApplyUrl(html: string): string | null {
  const m = html.match(/<code[^>]*id="applyUrl"[^>]*>\s*<!--\s*"?([^"<]+?)"?\s*-->/i);
  if (!m) return null;
  const raw = m[1].replace(/&amp;/g, "&");
  try {
    const u = new URL(raw);
    const target = u.searchParams.get("url");
    return target ? stripTracking(target) : stripTracking(raw);
  } catch {
    return null;
  }
}

function stripTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|trk|ref|refId|trackingId|source$|src$)/i.test(k)) u.searchParams.delete(k);
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** Pull LinkedIn job ids out of an alert email (HTML or plain text, or a whole .eml). */
export function parseAlertEmail(content: string): string[] {
  const decoded = content
    .replace(/=\r?\n/g, "") // quoted-printable soft breaks
    .replace(/=3D/gi, "=")
    .replace(/&amp;/g, "&");
  const ids = new Set<string>();
  for (const m of decoded.matchAll(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?\s"'<>]*-)?(\d{8,})/g)) ids.add(m[1]);
  for (const m of decoded.matchAll(/currentJobId=(\d{8,})/g)) ids.add(m[1]);
  return [...ids];
}

/** Also accept a plain LinkedIn job link the user pastes. */
export function linkedInJobIdFromUrl(url: string): string | null {
  return parseAlertEmail(url)[0] ?? null;
}

export async function runSearch(s: LinkedInSearch): Promise<LinkedInCard[]> {
  const cards: LinkedInCard[] = [];
  const seen = new Set<string>();
  const pages = Math.min(s.maxPages ?? 3, 5);
  for (let i = 0; i < pages; i++) {
    const html = await getText(searchUrl(s, i * PAGE_SIZE));
    if (!html) break;
    const page = parseSearchHtml(html).filter((c) => !seen.has(c.jobId));
    if (page.length === 0) break;
    page.forEach((c) => seen.add(c.jobId));
    cards.push(...page);
  }
  return cards;
}

export async function fetchPosting(jobId: string): Promise<LinkedInPosting | null> {
  const html = await getText(`${BASE}/jobPosting/${jobId}`);
  return html ? parsePostingHtml(jobId, html) : null;
}
