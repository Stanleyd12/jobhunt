import "server-only";
import { getDb, parseJson } from "./db";
import { getProfile } from "./profile";
import { scoreJob } from "./match";
import { resolveToCompanySite, type BoardCache } from "./ats/resolve";
import { detectAts } from "./ats/detect";
import { fetchAtsJob } from "./ats/boards";
import type { AtsJob } from "./ats/types";
import { fetchPosting, runSearch, type LinkedInSearch } from "./sources/linkedin";

export interface RunReport {
  found: number;
  new: number;
  resolved: number;
  notFound: number;
  scored: number;
  errors: string[];
}

const emptyReport = (): RunReport => ({ found: 0, new: 0, resolved: 0, notFound: 0, scored: 0, errors: [] });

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
  const profile = getProfile();
  if (!profile) return;
  const db = getDb();
  const done = db.prepare("SELECT 1 FROM matches WHERE job_id = ? AND profile_id = ?").get(jobId, profile.id);
  if (done) return;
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
    db.prepare(
      `INSERT OR REPLACE INTO matches (job_id, profile_id, score, summary, reasons, gaps, dealbreakers)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(jobId, profile.id, m.score, m.summary, JSON.stringify(m.reasons), JSON.stringify(m.gaps), JSON.stringify(m.dealbreakers));
    report.scored++;
  } catch (e) {
    report.errors.push(`Scoring ${job.title} at ${job.company}: ${(e as Error).message}`);
  }
}

/** Store one LinkedIn listing, find it on the company site, and score it. Skips ids seen before. */
async function ingestLinkedIn(jobId: string, report: RunReport, cache: BoardCache) {
  const db = getDb();
  const seen = db.prepare("SELECT id FROM listings WHERE source = 'linkedin' AND source_id = ?").get(jobId);
  if (seen) return;
  report.new++;
  const posting = await fetchPosting(jobId);
  if (!posting || !posting.title) {
    report.errors.push(`LinkedIn job ${jobId}: couldn't read the posting`);
    return;
  }
  const listing = db
    .prepare(
      `INSERT INTO listings (source, source_id, kind, url, title, company, location, posted_at, raw)
       VALUES ('linkedin', ?, 'job', ?, ?, ?, ?, ?, ?)`,
    )
    .run(jobId, posting.url, posting.title, posting.company, posting.location, posting.postedAt, JSON.stringify(posting));
  const listingId = Number(listing.lastInsertRowid);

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
  if (res.status === "not_found") {
    db.prepare("UPDATE listings SET resolve_status = ? WHERE id = ?").run(
      posting.externalApplyUrl ? "not_found" : "easy_apply_only",
      listingId,
    );
    report.notFound++;
    return;
  }
  // Keep the richer LinkedIn description if the ATS didn't give one.
  const job = { ...res.job, description: res.job.description ?? posting.description };
  const id = upsertJob(job);
  db.prepare("UPDATE listings SET resolve_status = 'resolved', job_id = ? WHERE id = ?").run(id, listingId);
  report.resolved++;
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
        await ingestLinkedIn(c.jobId, report, cache);
      } catch (e) {
        report.errors.push(`${c.title} at ${c.company}: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    report.errors.push(`LinkedIn search failed: ${(e as Error).message}`);
  }
  return report;
}

export async function ingestLinkedInIds(ids: string[]): Promise<RunReport> {
  const report = emptyReport();
  report.found = ids.length;
  const cache: BoardCache = new Map();
  for (const id of ids) {
    try {
      await ingestLinkedIn(id, report, cache);
    } catch (e) {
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

/** Score every job that has no match yet for the current profile (e.g. after the profile changes). */
export async function rescoreAll(force = false): Promise<RunReport> {
  const report = emptyReport();
  const profile = getProfile();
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
