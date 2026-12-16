import * as cheerio from "cheerio";
import { getJson, HttpError } from "../http";
import type { AtsJob, AtsKind } from "./types";

/**
 * Public job board APIs. These are the feeds the vendors publish for career pages,
 * so reading them needs no account and no scraping.
 */

export function htmlToText(html: string | null | undefined): string | null {
  if (!html) return null;
  // Greenhouse returns entity-escaped HTML; decode once, then strip tags.
  const decoded = html.includes("&lt;") ? cheerio.load(`<div>${html}</div>`)("div").text() : html;
  const $ = cheerio.load(decoded);
  $("br").replaceWith("\n");
  $("p, li, h1, h2, h3, h4, div").each((_, el) => {
    $(el).append("\n");
  });
  return $.root().text().replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- Greenhouse ----------
interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  updated_at?: string;
  first_published?: string;
  content?: string;
  company_name?: string;
}

function fromGreenhouse(board: string, j: GhJob): AtsJob {
  const loc = j.location?.name ?? null;
  return {
    ats: "greenhouse",
    board,
    jobId: String(j.id),
    company: j.company_name ?? board,
    title: j.title,
    location: loc,
    remote: loc ? /remote/i.test(loc) : null,
    salary: null,
    description: htmlToText(j.content),
    applyUrl: j.absolute_url,
    postedAt: j.first_published ?? j.updated_at ?? null,
  };
}

async function greenhouseBoard(board: string): Promise<AtsJob[] | null> {
  const data = await getJson<{ jobs: GhJob[] }>(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`,
  );
  return data ? data.jobs.map((j) => fromGreenhouse(board, j)) : null;
}

async function greenhouseJob(board: string, id: string): Promise<AtsJob | null> {
  const j = await getJson<GhJob>(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(id)}`,
  );
  return j ? fromGreenhouse(board, j) : null;
}

// ---------- Lever ----------
interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: { location?: string; allLocations?: string[]; commitment?: string };
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: { text: string; content: string }[];
  workplaceType?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

function fromLever(board: string, p: LeverPosting): AtsJob {
  const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content) ?? ""}`).join("\n\n");
  const sr = p.salaryRange;
  return {
    ats: "lever",
    board,
    jobId: p.id,
    company: board,
    title: p.text,
    location: p.categories?.location ?? null,
    remote: p.workplaceType ? p.workplaceType === "remote" : null,
    salary: sr?.min ? `${sr.currency ?? ""} ${sr.min}-${sr.max ?? ""} ${sr.interval ?? ""}`.trim() : null,
    description: [p.descriptionPlain, lists, p.additionalPlain].filter(Boolean).join("\n\n") || null,
    applyUrl: p.hostedUrl,
    postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
  };
}

async function leverBoard(board: string): Promise<AtsJob[] | null> {
  const data = await getJson<LeverPosting[]>(
    `https://api.lever.co/v0/postings/${encodeURIComponent(board)}?mode=json`,
  );
  return data ? data.map((p) => fromLever(board, p)) : null;
}

async function leverJob(board: string, id: string): Promise<AtsJob | null> {
  const p = await getJson<LeverPosting>(
    `https://api.lever.co/v0/postings/${encodeURIComponent(board)}/${encodeURIComponent(id)}?mode=json`,
  );
  return p ? fromLever(board, p) : null;
}

// ---------- Ashby ----------
interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  isRemote?: boolean;
  workplaceType?: string;
  jobUrl: string;
  applyUrl?: string;
  publishedAt?: string;
  descriptionPlain?: string;
  compensation?: { compensationTierSummary?: string };
}

function fromAshby(board: string, j: AshbyJob): AtsJob {
  return {
    ats: "ashby",
    board,
    jobId: j.id,
    company: board,
    title: j.title,
    location: j.location ?? null,
    remote: j.isRemote ?? (j.workplaceType ? j.workplaceType === "Remote" : null),
    salary: j.compensation?.compensationTierSummary ?? null,
    description: j.descriptionPlain ?? null,
    applyUrl: j.jobUrl,
    postedAt: j.publishedAt ?? null,
  };
}

async function ashbyBoard(board: string): Promise<AtsJob[] | null> {
  const data = await getJson<{ jobs: AshbyJob[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`,
  );
  return data ? data.jobs.map((j) => fromAshby(board, j)) : null;
}

// ---------- Workable ----------
interface WorkableAccount {
  name?: string;
  jobs: {
    title: string;
    shortcode: string;
    url: string;
    city?: string;
    state?: string;
    country?: string;
    telecommuting?: boolean;
    published_on?: string;
  }[];
}

async function workableBoard(board: string): Promise<AtsJob[] | null> {
  const data = await getJson<WorkableAccount>(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(board)}`,
  );
  if (!data) return null;
  return data.jobs.map((j) => ({
    ats: "workable" as const,
    board,
    jobId: j.shortcode,
    company: data.name ?? board,
    title: j.title,
    location: [j.city, j.state, j.country].filter(Boolean).join(", ") || null,
    remote: j.telecommuting ?? null,
    salary: null,
    description: null,
    applyUrl: j.url,
    postedAt: j.published_on ?? null,
  }));
}

// ---------- SmartRecruiters ----------
interface SrPosting {
  id: string;
  name: string;
  releasedDate?: string;
  company?: { name?: string };
  location?: { city?: string; region?: string; country?: string; remote?: boolean };
}

async function smartRecruitersBoard(board: string): Promise<AtsJob[] | null> {
  const data = await getJson<{ content: SrPosting[] }>(
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings?limit=100`,
  );
  if (!data || data.content.length === 0) return data ? [] : null;
  return data.content.map((p) => ({
    ats: "smartrecruiters" as const,
    board,
    jobId: p.id,
    company: p.company?.name ?? board,
    title: p.name,
    location: [p.location?.city, p.location?.region, p.location?.country].filter(Boolean).join(", ") || null,
    remote: p.location?.remote ?? null,
    salary: null,
    description: null,
    applyUrl: `https://jobs.smartrecruiters.com/${board}/${p.id}`,
    postedAt: p.releasedDate ?? null,
  }));
}

// ---------- dispatch ----------
export const BOARD_FETCHERS: Partial<Record<AtsKind, (board: string) => Promise<AtsJob[] | null>>> = {
  greenhouse: greenhouseBoard,
  lever: leverBoard,
  ashby: ashbyBoard,
  workable: workableBoard,
  smartrecruiters: smartRecruitersBoard,
};

/** Fetch a whole board; null when the board doesn't exist. Network errors other than 404 are rethrown. */
export async function fetchBoard(ats: AtsKind, board: string): Promise<AtsJob[] | null> {
  const f = BOARD_FETCHERS[ats];
  if (!f) return null;
  try {
    return await f(board);
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  }
}

/** Fetch one posting when we already know the board and id. */
export async function fetchAtsJob(ats: AtsKind, board: string, id: string): Promise<AtsJob | null> {
  if (ats === "greenhouse") return greenhouseJob(board, id);
  if (ats === "lever") return leverJob(board, id);
  const all = await fetchBoard(ats, board);
  return all?.find((j) => j.jobId === id) ?? null;
}
