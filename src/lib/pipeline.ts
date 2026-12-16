import "server-only";
import { getDb, parseJson } from "./db";
import { getProfile, pinnedProfileId } from "./profile";
import { scoreJob } from "./match";
import { resolveToCompanySite, type BoardCache } from "./ats/resolve";
import { detectAts } from "./ats/detect";
import { fetchAtsJob } from "./ats/boards";
import type { AtsJob } from "./ats/types";
import { fetchPosting, runSearch, type LinkedInCard, type LinkedInSearch } from "./sources/linkedin";
import { ThrottledError } from "./http";
import type { Lead } from "./sources/jobsites";

/** What a background run is doing right now, so each new match remembers where it was found. */
const ctx = globalThis as unknown as { __jobhuntFound?: { runId: number | null; via: string } };
export function foundVia(via: string, runId?: number | null) {
  ctx.__jobhuntFound = { runId: runId ?? ctx.__jobhuntFound?.runId ?? null, via };
}
export function clearFoundVia() {
  ctx.__jobhuntFound = undefined;
}

export interface RunReport {
  found: number;
  new: number;
  resolved: number;
  notFound: number;
  /** Company-site jobs we can't fill automatically; applied to through LinkedIn's link. */
  viaLinkedIn: number;
  scored: number;
  throttled?: boolean;
  errors: string[];
}

export const emptyReport = (): RunReport => ({ found: 0, new: 0, resolved: 0, notFound: 0, viaLinkedIn: 0, scored: 0, errors: [] });

function upsertJob(j: AtsJob): number {
  const db = getDb();
  db.prepare(
    `INSERT INTO jobs (ats, ats_board, ats_job_id, company, title, location, remote, salary, description, apply_url, posted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (apply_url) DO UPDATE SET
       title = excluded.title, location = excluded.location, salary = COALESCE(excluded.salary, jobs.salary),
       description = COALESCE(excluded.description, jobs.description)`,
  ).run(
    j.ats,
    j.board,
    j.jobId,
    j.company,
    j.title,
    j.location,
    j.remote == null ? null : j.remote ? 1 : 0,
    j.salary,
    j.description,
    j.applyUrl,
    j.postedAt,
  );
  const row = db.prepare("SELECT id FROM jobs WHERE apply_url = ?").get(j.applyUrl) as { id: number };
  return row.id;
}

async function scoreIfNeeded(jobId: number, report: RunReport) {
  const profile = getProfile(pinnedProfileId());
  if (!profile) return;
  const db = getDb();
  const done = db.prepare("SELECT prefs FROM matches WHERE job_id = ? AND profile_id = ?").get(jobId, profile.id) as
    | { prefs: number }
    | undefined;
  // Scored already against what the person wants now: nothing to do.
  if (done && done.prefs >= profile.prefs) return;
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as Record<string, unknown>;
  try {
    const m = await scoreJob(profile.data, {
      company: String(job.company),
      title: String(job.title),
      location: (job.location as string) ?? null,
      remote: job.remote == null ? null : Boolean(job.remote),
      salary: (job.salary as string) ?? null,
      description: (job.description as string) ?? null,
    });
    const found = ctx.__jobhuntFound;
    // A rescore keeps where and when the job was first found, and whether it was hidden.
    db.prepare(
      `INSERT INTO matches (job_id, profile_id, score, summary, reasons, gaps, dealbreakers, prefs, found_via, run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (job_id, profile_id) DO UPDATE SET score = excluded.score, summary = excluded.summary,
         reasons = excluded.reasons, gaps = excluded.gaps, dealbreakers = excluded.dealbreakers, prefs = excluded.prefs`,
    ).run(
      jobId,
      profile.id,
      m.score,
      m.summary,
      JSON.stringify(m.reasons),
      JSON.stringify(m.gaps),
      JSON.stringify(m.dealbreakers),
      profile.prefs,
      found?.via ?? null,
      found?.runId ?? null,
    );
    report.scored++;
  } catch (e) {
    report.errors.push(`Scoring ${job.title} at ${job.company}: ${(e as Error).message}`);
  }
}

/**
 * Store one LinkedIn listing, find it on the company's site, and score it. Skips ids seen before.
 *
 * To keep LinkedIn requests low, a listing from search results is first looked up on the public ATS
 * boards using only its title and company. LinkedIn's own posting page is opened only when that fails.
 * Listings that apply on the company's site but aren't on a board we can read are kept as
 * "apply via LinkedIn" jobs, so the user still sees them.
 */
async function ingestLinkedIn(jobId: string, report: RunReport, cache: BoardCache, card?: LinkedInCard) {
  const db = getDb();
  const seen = db.prepare("SELECT id, job_id FROM listings WHERE source = 'linkedin' AND source_id = ?").get(jobId) as
    | { id: number; job_id: number | null }
    | undefined;
  if (seen) {
    // Found earlier, maybe for another career track: score it for this one.
    if (seen.job_id) await scoreIfNeeded(seen.job_id, report);
    return;
  }
  report.new++;

  const insertListing = (p: { url: string; title: string; company: string; location: string | null; postedAt: string | null }, raw: unknown, status: string, jobRowId: number | null) =>
    db
      .prepare(
        `INSERT INTO listings (source, source_id, kind, url, title, company, location, posted_at, raw, resolve_status, job_id)
         VALUES ('linkedin', ?, 'job', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(jobId, p.url, p.title, p.company, p.location, p.postedAt, JSON.stringify(raw), status, jobRowId);

  // 1. Board lookup from the search card alone: no LinkedIn request.
  if (card) {
    const res = await resolveToCompanySite(
      { title: card.title, company: card.company, location: card.location, externalApplyUrl: null, description: null },
      cache,
    );
    if (res.status === "resolved") {
      let job = res.job;
      if (!job.description) {
        const posting = await fetchPosting(jobId).catch(() => null);
        job = { ...job, description: posting?.description ?? null };
      }
      const id = upsertJob(job);
      insertListing(card, card, "resolved", id);
      report.resolved++;
      await scoreIfNeeded(id, report);
      return;
    }
  }

  // 2. Open the LinkedIn posting for its description and how it applies.
  let posting: Awaited<ReturnType<typeof fetchPosting>> = null;
  let throttled: unknown = null;
  try {
    posting = await fetchPosting(jobId);
  } catch (e) {
    if (!(e instanceof ThrottledError)) throw e;
    throttled = e;
  }
  if (!posting || !posting.title) {
    // LinkedIn wouldn't show the posting (it often throttles). With the card from search or an alert email
    // we still know the title, company and place, so keep it with LinkedIn's link rather than lose it.
    if (card) {
      const id = upsertJob({
        ats: "linkedin",
        board: null,
        jobId,
        company: card.company,
        title: card.title,
        location: card.location,
        remote: card.location ? /remote/i.test(card.location) : null,
        salary: null,
        description: null,
        applyUrl: card.url,
        postedAt: card.postedAt,
      });
      insertListing(card, card, "linkedin_only", id);
      report.viaLinkedIn++;
      await scoreIfNeeded(id, report);
    } else {
      report.errors.push(`LinkedIn job ${jobId}: couldn't read the posting`);
    }
    if (throttled) throw throttled;
    return;
  }
  const res = await resolveToCompanySite(
    {
      title: posting.title,
      company: posting.company,
      location: posting.location,
      externalApplyUrl: posting.externalApplyUrl,
      description: posting.description,
    },
    cache,
  );
  if (res.status === "resolved") {
    const id = upsertJob({ ...res.job, description: res.job.description ?? posting.description });
    insertListing(posting, posting, "resolved", id);
    report.resolved++;
    await scoreIfNeeded(id, report);
    return;
  }
  if (posting.applyType === "easy_apply") {
    insertListing(posting, posting, "easy_apply_only", null);
    report.notFound++;
    return;
  }
  // Applies on the company's site, but not one we can read or fill: keep it, apply through LinkedIn's link.
  const id = upsertJob({
    ats: "linkedin",
    board: null,
    jobId,
    company: posting.company,
    title: posting.title,
    location: posting.location,
    remote: posting.location ? /remote/i.test(posting.location) : null,
    salary: null,
    description: posting.description,
    applyUrl: posting.url,
    postedAt: card?.postedAt ?? null,
  });
  insertListing(posting, posting, "linkedin_only", id);
  report.viaLinkedIn++;
  await scoreIfNeeded(id, report);
}

export async function runLinkedInSearch(search: LinkedInSearch): Promise<RunReport> {
  const report = emptyReport();
  const cache: BoardCache = new Map();
  try {
    const cards = await runSearch(search);
    report.found = cards.length;
    for (const c of cards) {
      try {
        await ingestLinkedIn(c.jobId, report, cache, c);
      } catch (e) {
        if (e instanceof ThrottledError) {
          report.throttled = true;
          break;
        }
        report.errors.push(`${c.title} at ${c.company}: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    report.errors.push(`LinkedIn search failed: ${(e as Error).message}`);
  }
  return report;
}

export async function ingestLinkedInIds(ids: string[], cards: LinkedInCard[] = [], cache: BoardCache = new Map()): Promise<RunReport> {
  const report = emptyReport();
  report.found = ids.length;
  const byId = new Map(cards.map((c) => [c.jobId, c]));
  for (const id of ids) {
    try {
      await ingestLinkedIn(id, report, cache, byId.get(id));
    } catch (e) {
      if (e instanceof ThrottledError) {
        report.throttled = true;
        report.errors.push("LinkedIn asked us to slow down, so this run stopped early. The rest are picked up next run.");
        break;
      }
      report.errors.push(`LinkedIn job ${id}: ${(e as Error).message}`);
    }
  }
  return report;
}

/** A link the user pastes: a company ATS posting (preferred) or any careers page. */
export async function ingestCompanyUrl(url: string, fallback?: { title?: string; company?: string }): Promise<RunReport> {
  const report = emptyReport();
  report.found = 1;
  const ref = detectAts(url);
  let job: AtsJob | null = null;
  if (ref.ats !== "other" && ref.board && ref.jobId) {
    job = await fetchAtsJob(ref.ats, ref.board, ref.jobId).catch(() => null);
  }
  if (!job) {
    if (!fallback?.title || !fallback?.company) {
      report.errors.push("Couldn't read that posting. Add the title and company and try again.");
      return report;
    }
    job = {
      ...ref,
      company: fallback.company,
      title: fallback.title,
      location: null,
      remote: null,
      salary: null,
      description: null,
      applyUrl: url,
      postedAt: null,
    };
  }
  const id = upsertJob(job);
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO listings (source, source_id, kind, url, title, company, resolve_status, job_id)
       VALUES ('manual', ?, 'job', ?, ?, ?, 'resolved', ?)`,
    )
    .run(url, url, job.title, job.company, id);
  report.new = 1;
  report.resolved = 1;
  await scoreIfNeeded(id, report);
  return report;
}

/**
 * A job from another job site or an alert email. Looked up on the company's own board first (so Quick apply
 * works); kept with the site's link when it isn't there.
 */
export async function ingestLead(lead: Lead, report: RunReport, cache: BoardCache = new Map()): Promise<number | null> {
  const db = getDb();
  const seen = db.prepare("SELECT job_id FROM listings WHERE source = ? AND source_id = ?").get(lead.site, lead.id) as
    | { job_id: number | null }
    | undefined;
  if (seen) {
    if (seen.job_id) await scoreIfNeeded(seen.job_id, report);
    return seen.job_id;
  }
  report.new++;
  const direct = lead.applyUrl && detectAts(lead.applyUrl).ats !== "other" ? lead.applyUrl : null;
  const res = await resolveToCompanySite(
    { title: lead.title, company: lead.company, location: lead.location, externalApplyUrl: direct, description: lead.description },
    cache,
  ).catch(() => ({ status: "not_found" as const }));
  let job: AtsJob;
  if (res.status === "resolved") {
    job = { ...res.job, description: res.job.description ?? lead.description, salary: res.job.salary ?? lead.salary, postedAt: res.job.postedAt ?? lead.postedAt };
    report.resolved++;
  } else {
    job = {
      ats: "external",
      board: lead.site,
      jobId: lead.id,
      company: lead.company,
      title: lead.title,
      location: lead.location,
      remote: lead.remote,
      salary: lead.salary,
      description: lead.description,
      applyUrl: lead.applyUrl ?? lead.url,
      postedAt: lead.postedAt,
    };
    report.viaLinkedIn++;
  }
  const id = upsertJob(job);
  db.prepare(
    `INSERT OR IGNORE INTO listings (source, source_id, kind, url, title, company, location, posted_at, resolve_status, job_id)
     VALUES (?, ?, 'job', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(lead.site, lead.id, lead.url, lead.title, lead.company, lead.location, lead.postedAt, res.status === "resolved" ? "resolved" : "site_only", id);
  await scoreIfNeeded(id, report);
  return id;
}

/** Matches scored against older preferences, best first, so a run can recheck them. */
export function staleMatches(profileId: number, prefs: number, limit: number): number[] {
  const rows = getDb()
    .prepare(
      `SELECT m.job_id FROM matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.profile_id = ? AND m.prefs < ? AND m.dismissed = 0 AND j.status = 'open'
       ORDER BY m.score DESC LIMIT ?`,
    )
    .all(profileId, prefs, limit) as { job_id: number }[];
  return rows.map((r) => r.job_id);
}

/** Rescore one job for the pinned track (used for rechecks after the person's preferences change). */
export async function rescoreJob(jobId: number, report: RunReport) {
  await scoreIfNeeded(jobId, report);
}

/** A job found directly on a company's board: store it, fill in its description if needed, score it. */
export async function ingestBoardJob(job: AtsJob, report: RunReport): Promise<number> {
  let full = job;
  if (!full.description && full.board && full.jobId) {
    const detail = await fetchAtsJob(full.ats, full.board, full.jobId).catch(() => null);
    if (detail) full = { ...detail, company: job.company };
  }
  const id = upsertJob(full);
  report.new++;
  report.resolved++;
  await scoreIfNeeded(id, report);
  return id;
}

/** Jobs already stored with a match for this track, by apply URL, so board runs skip them. */
export function knownApplyUrls(profileId: number): Set<string> {
  const rows = getDb()
    .prepare("SELECT j.apply_url FROM jobs j JOIN matches m ON m.job_id = j.id AND m.profile_id = ?")
    .all(profileId) as { apply_url: string }[];
  return new Set(rows.map((r) => r.apply_url));
}

/** Score every job that has no match yet for the current profile (e.g. after the profile changes). */
export async function rescoreAll(force = false): Promise<RunReport> {
  const report = emptyReport();
  const profile = getProfile(pinnedProfileId());
  if (!profile) return report;
  const db = getDb();
  if (force) db.prepare("DELETE FROM matches WHERE profile_id = ?").run(profile.id);
  const ids = db
    .prepare(
      `SELECT j.id FROM jobs j LEFT JOIN matches m ON m.job_id = j.id AND m.profile_id = ?
       WHERE m.job_id IS NULL AND j.status = 'open'`,
    )
    .all(profile.id) as { id: number }[];
  for (const { id } of ids) await scoreIfNeeded(id, report);
  return report;
}

export { parseJson };
