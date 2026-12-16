import * as cheerio from "cheerio";
import { getJson, getText } from "../http";
import { htmlToText } from "../ats/boards";

/**
 * Job sites with open, key-free feeds. Most are remote-only boards, which is where LinkedIn's
 * logged-out search is weakest. Each returns plain "leads": a title, a company and a link.
 * The pipeline then looks for the same job on the company's own careers board (so Quick apply works),
 * and keeps the lead with the site's own link when it can't.
 */

export interface Lead {
  /** Which site it came from, e.g. "remotive". Also used for the listing's source. */
  site: string;
  /** The site's own id for the job (or its URL). */
  id: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean | null;
  salary: string | null;
  description: string | null;
  /** The posting on the site (where the person can read and apply). */
  url: string;
  /** A direct link to the company's application, when the site gives one. */
  applyUrl: string | null;
  postedAt: string | null;
}

export const SITE_NAMES: Record<string, string> = {
  remotive: "Remotive",
  jobicy: "Jobicy",
  remoteok: "Remote OK",
  themuse: "The Muse",
  weworkremotely: "We Work Remotely",
  email: "your email alerts",
  linkedin: "LinkedIn",
  manual: "a link you added",
};

const money = (min?: number | null, max?: number | null, cur = "USD", period = "year") => {
  if (!min && !max) return null;
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
  const sym = cur === "USD" ? "$" : `${cur} `;
  const range = min && max && min !== max ? `${sym}${k(min)} - ${sym}${k(max)}` : `${sym}${k((max || min)!)}`;
  return period && period !== "year" && period !== "yearly" && period !== "annual" ? `${range} per ${period}` : range;
};

const iso = (d: unknown): string | null => {
  if (d == null || d === "") return null;
  const t = typeof d === "number" ? d * (d < 1e12 ? 1000 : 1) : Date.parse(String(d).replace(" ", "T"));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// ---------- Remotive (remote only) ----------
interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  candidate_required_location?: string;
  salary?: string;
  publication_date?: string;
  description?: string;
}
export function parseRemotive(data: { jobs?: RemotiveJob[] } | null): Lead[] {
  return (data?.jobs ?? []).map((j) => ({
    site: "remotive",
    id: String(j.id),
    title: j.title,
    company: j.company_name,
    location: `Remote${j.candidate_required_location ? ` (${j.candidate_required_location})` : ""}`,
    remote: true,
    salary: j.salary?.trim() || null,
    description: htmlToText(j.description),
    url: j.url,
    applyUrl: null,
    postedAt: iso(j.publication_date),
  }));
}
async function remotive(q: string): Promise<Lead[]> {
  return parseRemotive(await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=50`, { gapMs: 3000 }));
}

// ---------- Jobicy (remote only) ----------
interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobGeo?: string;
  jobDescription?: string;
  jobExcerpt?: string;
  pubDate?: string;
  salaryMin?: number;
  salaryMax?: number;
  annualSalaryMin?: number;
  annualSalaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: string;
}
export function parseJobicy(data: { jobs?: JobicyJob[] } | null): Lead[] {
  return (data?.jobs ?? []).map((j) => ({
    site: "jobicy",
    id: String(j.id),
    title: htmlToText(j.jobTitle) ?? j.jobTitle,
    company: htmlToText(j.companyName) ?? j.companyName,
    location: `Remote${j.jobGeo ? ` (${j.jobGeo})` : ""}`,
    remote: true,
    salary: money(j.salaryMin ?? j.annualSalaryMin, j.salaryMax ?? j.annualSalaryMax, j.salaryCurrency, j.salaryPeriod ?? "year"),
    description: htmlToText(j.jobDescription ?? j.jobExcerpt),
    url: j.url,
    applyUrl: null,
    postedAt: iso(j.pubDate),
  }));
}
async function jobicy(q: string): Promise<Lead[]> {
  const tag = q.toLowerCase().split(/\s+/).slice(0, 3).join("-");
  return parseJobicy(await getJson(`https://jobicy.com/api/v2/remote-jobs?count=50&tag=${encodeURIComponent(tag)}`, { gapMs: 3000 }));
}

// ---------- Remote OK (remote only; one feed per tag) ----------
interface RemoteOkJob {
  id?: string | number;
  position?: string;
  company?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  date?: string;
  epoch?: number;
  description?: string;
  url?: string;
  apply_url?: string;
}
export function parseRemoteOk(data: RemoteOkJob[] | null): Lead[] {
  // The first entry is the site's legal notice, not a job.
  return (data ?? [])
    .filter((j) => j.position && j.company && j.url)
    .map((j) => ({
      site: "remoteok",
      id: String(j.id),
      title: j.position!,
      company: j.company!,
      location: `Remote${j.location ? ` (${j.location})` : ""}`,
      remote: true,
      salary: money(j.salary_min, j.salary_max),
      description: htmlToText(j.description),
      url: j.url!,
      applyUrl: null,
      postedAt: iso(j.date ?? j.epoch),
    }));
}
async function remoteok(q: string): Promise<Lead[]> {
  const tag = q.toLowerCase().split(/\s+/)[0];
  return parseRemoteOk(await getJson(`https://remoteok.com/api?tag=${encodeURIComponent(tag)}`, { gapMs: 5000 }));
}

// ---------- The Muse (city and remote jobs, by category) ----------
interface MuseJob {
  id: number;
  name: string;
  company?: { name?: string };
  locations?: { name: string }[];
  publication_date?: string;
  refs?: { landing_page?: string };
  contents?: string;
}
export function parseMuse(data: { results?: MuseJob[] } | null): Lead[] {
  return (data?.results ?? [])
    .filter((j) => j.company?.name && j.refs?.landing_page)
    .map((j) => {
      const loc = (j.locations ?? []).map((l) => l.name).join("; ") || null;
      return {
        site: "themuse",
        id: String(j.id),
        title: j.name,
        company: j.company!.name!,
        location: loc?.replace(/Flexible \/ Remote/i, "Remote") ?? null,
        remote: loc ? /remote/i.test(loc) : null,
        salary: null,
        description: htmlToText(j.contents),
        url: j.refs!.landing_page!,
        applyUrl: null,
        postedAt: iso(j.publication_date),
      };
    });
}
async function themuse(_q: string, places: string[]): Promise<Lead[]> {
  const p = new URLSearchParams({ page: "0", category: "Software Engineering", descending: "true" });
  for (const place of ["Flexible / Remote", ...places]) p.append("location", place);
  return parseMuse(await getJson(`https://www.themuse.com/api/public/jobs?${p}`, { gapMs: 3000 }));
}

// ---------- We Work Remotely (remote only, RSS) ----------
export function parseWwrRss(xml: string | null): Lead[] {
  if (!xml) return [];
  const $ = cheerio.load(xml, { xml: true });
  const out: Lead[] = [];
  $("item").each((_, el) => {
    const item = $(el);
    const raw = item.find("title").text().trim();
    const i = raw.indexOf(":");
    if (i < 1) return;
    const url = item.find("link").text().trim() || item.find("guid").text().trim();
    out.push({
      site: "weworkremotely",
      id: url,
      title: raw.slice(i + 1).trim(),
      company: raw.slice(0, i).trim(),
      location: `Remote${item.find("region").text().trim() ? ` (${item.find("region").text().trim()})` : ""}`,
      remote: true,
      salary: null,
      description: htmlToText(item.find("description").text()),
      url,
      applyUrl: null,
      postedAt: iso(item.find("pubDate").text()),
    });
  });
  return out;
}
async function weworkremotely(): Promise<Lead[]> {
  const feeds = ["remote-programming-jobs", "remote-back-end-programming-jobs", "remote-full-stack-programming-jobs"];
  const out: Lead[] = [];
  for (const f of feeds) out.push(...parseWwrRss(await getText(`https://weworkremotely.com/categories/${f}.rss`, { gapMs: 3000 })));
  return out;
}

/** Look on every site for a few keywords. A site that fails is skipped; the rest still count. */
export async function searchJobSites(
  keywords: string[],
  opts: { places?: string[]; remote?: boolean; onSite?: (site: string, found: number, error?: string) => void } = {},
): Promise<Lead[]> {
  const words = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))].slice(0, 4);
  const tasks: [string, () => Promise<Lead[]>][] = [["themuse", () => themuse("", opts.places ?? [])]];
  if (opts.remote !== false) {
    tasks.push(
      ["remotive", async () => (await Promise.all(words.map(remotive))).flat()],
      ["jobicy", async () => (await Promise.all(words.map(jobicy))).flat()],
      ["remoteok", async () => (await Promise.all([...new Set(words.map((w) => w.split(/\s+/)[0].toLowerCase()))].map(remoteok))).flat()],
      ["weworkremotely", weworkremotely],
    );
  }
  const results = await Promise.all(
    tasks.map(async ([site, run]) => {
      try {
        const leads = await run();
        opts.onSite?.(site, leads.length);
        return leads;
      } catch (e) {
        opts.onSite?.(site, 0, (e as Error).message);
        return [];
      }
    }),
  );
  const seen = new Set<string>();
  return results.flat().filter((l) => {
    const k = `${l.company.toLowerCase()}|${l.title.toLowerCase()}`;
    if (seen.has(k) || !l.title || !l.company) return false;
    seen.add(k);
    return true;
  });
}
