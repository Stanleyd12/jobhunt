/**
 * Plain facts pulled from a posting for display and filtering: pay, where and how you'd work, and how old it is.
 * Pure functions, no I/O.
 */

export interface Pay {
  /** Yearly numbers (hourly pay is converted at 2,080 hours). */
  min: number;
  max: number;
  hourly: boolean;
  label: string;
}

const NUM = String.raw`\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?[kK]?)`;
const RANGE = new RegExp(`${NUM}\\s*(?:-|–|—|to)\\s*${NUM}`);
const SINGLE = new RegExp(NUM);

function toNumber(raw: string): number {
  const s = raw.replace(/[,\s$]/g, "");
  return /k$/i.test(s) ? parseFloat(s) * 1000 : parseFloat(s);
}

const short = (n: number, hourly: boolean) => (hourly ? `$${Math.round(n / 2080)}/hr` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${n}`);

/** Find the pay in the salary field or the posting text. Ignores numbers that aren't pay (e.g. "$5M raised"). */
export function parsePay(...texts: (string | null | undefined)[]): Pay | null {
  for (const text of texts) {
    if (!text) continue;
    for (const re of [RANGE, SINGLE]) {
      for (const m of text.matchAll(new RegExp(re.source, "g"))) {
        const around = text.slice(Math.max(0, m.index! - 80), m.index! + m[0].length + 40).toLowerCase();
        if (/\b(million|billion|raised|funding|revenue|valuation|series [a-e])\b|\$\d+(\.\d+)?\s?[mb]\b/.test(around)) continue;
        const hourly = /(\/\s?h(ou)?r|per hour|hourly|an hour)/.test(around);
        let a = toNumber(m[1]);
        let b = m[2] ? toNumber(m[2]) : a;
        if (hourly) {
          if (a < 10 || a > 500) continue;
          a *= 2080;
          b *= 2080;
        } else if (a < 20000 || a > 2_000_000) continue;
        if (b < a) b = a;
        const label = a === b ? short(a, hourly) : `${short(a, hourly)}–${short(b, hourly)}`;
        return { min: a, max: b, hourly, label };
      }
    }
  }
  return null;
}

export type Workplace = "remote" | "hybrid" | "onsite" | "unknown";

export function workplaceOf(job: { remote: boolean | null; location: string | null; title: string; description?: string | null }): Workplace {
  const loc = `${job.location ?? ""} ${job.title}`.toLowerCase();
  const desc = (job.description ?? "").slice(0, 4000).toLowerCase();
  if (/hybrid/.test(loc)) return "hybrid";
  if (job.remote === true || /\bremote\b/.test(loc)) return /hybrid/.test(desc) && !/fully remote|100% remote/.test(desc) ? "hybrid" : "remote";
  if (/hybrid/.test(desc)) return "hybrid";
  if (/fully remote|100% remote|remote-first|work from anywhere/.test(desc)) return "remote";
  if (job.location) return "onsite";
  return "unknown";
}

export const WORKPLACE_LABEL: Record<Workplace, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site", unknown: "" };

/** Days since the posting went up (or since we found it, when the site doesn't say). */
export function ageDays(postedAt: string | null, foundAt: string | null, now = Date.now()): number | null {
  for (const t of [postedAt, foundAt]) {
    if (!t) continue;
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T00:00:00Z` : t.includes("T") ? t : t.replace(" ", "T") + "Z";
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms)) return Math.max(0, (now - ms) / 86_400_000);
  }
  return null;
}

export function ageLabel(days: number | null): string {
  if (days == null) return "";
  if (days < 1) return "Posted today";
  if (days < 2) return "Posted yesterday";
  if (days < 14) return `Posted ${Math.floor(days)} days ago`;
  if (days < 60) return `Posted ${Math.floor(days / 7)} weeks ago`;
  return `Posted ${Math.floor(days / 30)} months ago`;
}

/** The place without the noise: "Miami, FL, United States" -> "Miami, FL". */
export function shortPlace(location: string | null): string {
  if (!location) return "";
  return location
    .replace(/\b(United States( of America)?|USA)\b/gi, "")
    .replace(/\((remote|hybrid|on-?site)\)/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[,;|·-]+$/, "")
    .trim();
}

/** "Miami, FL · Hybrid", without saying "Remote" twice. */
export function placeLine(location: string | null, workplace: Workplace): string {
  const place = shortPlace(location);
  const how = WORKPLACE_LABEL[workplace];
  if (!place) return how;
  if (!how || place.toLowerCase().includes(how.toLowerCase())) return place;
  return `${place} · ${how}`;
}

/** "Dec 16" from a SQL time ("2026-12-16 21:04:00", UTC) or an ISO time. */
export function shortDay(t: string | null): string {
  if (!t) return "";
  const d = new Date(t.includes("T") ? t : t.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
