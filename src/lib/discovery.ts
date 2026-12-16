import "server-only";
import { getDb, parseJson } from "./db";
import { getProfile, pinProfile, activeProfileId } from "./profile";
import { planSearches, screenCards } from "./plan";
import { emptyReport, ingestBoardJob, ingestLinkedInIds, knownApplyUrls } from "./pipeline";
import { listSources, markSourceRun } from "./store";
import { runSearch } from "./sources/linkedin";
import { findCompanyBoard, suggestCompanies } from "./sources/companies";
import { ThrottledError } from "./http";
import type { BoardCache } from "./ats/resolve";
import type { AtsJob, AtsKind } from "./ats/types";

/** Most postings opened in one run. Keeps a run to roughly 10-15 minutes at LinkedIn's polite pace. */
const MAX_POSTINGS_PER_RUN = Number(process.env.JOBHUNT_MAX_PER_RUN ?? 40);
/** Most company-board jobs scored in one run. */
const MAX_BOARD_JOBS_PER_RUN = Number(process.env.JOBHUNT_MAX_BOARD_JOBS ?? 60);
const DAILY_HOURS = 20;

export interface RunProgress {
  step: string;
  companiesDone?: number;
  companiesTotal?: number;
  /** Jobs found directly on company boards (all can use Quick apply). */
  fromBoards?: number;
  searchesDone: number;
  searchesTotal: number;
  listingsSeen: number;
  opened: number;
  onCompanySites: number;
  viaLinkedIn: number;
  easyApplyOnly: number;
  scored: number;
  throttled: boolean;
  errors: string[];
}

export interface RunRow {
  id: number;
  status: "running" | "done" | "failed";
  trigger: string;
  progress: RunProgress;
  startedAt: string;
  finishedAt: string | null;
}

// Kept on globalThis so a dev-server reload doesn't start a second run alongside the first.
const g = globalThis as unknown as { __jobhuntRun?: Promise<void> | null };

/** The newest run for a career track (the open one by default). */
export function latestRun(profileId: number | null = activeProfileId()): RunRow | null {
  const r = getDb().prepare("SELECT * FROM runs WHERE profile_id = ? ORDER BY id DESC LIMIT 1").get(profileId ?? -1) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    id: Number(r.id),
    status: r.status as RunRow["status"],
    trigger: String(r.trigger),
    progress: parseJson<RunProgress>(r.progress, emptyProgress()),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string) ?? null,
  };
}

const emptyProgress = (): RunProgress => ({
  step: "Starting",
  searchesDone: 0,
  searchesTotal: 0,
  listingsSeen: 0,
  opened: 0,
  onCompanySites: 0,
  viaLinkedIn: 0,
  easyApplyOnly: 0,
  scored: 0,
  companiesDone: 0,
  companiesTotal: 0,
  fromBoards: 0,
  throttled: false,
  errors: [],
});

/** Replace the app's own searches and company list with a fresh plan from the profile. Ones the user added stay. */
export async function regenerateAutoSearches(profileId: number): Promise<number> {
  const profile = getProfile(profileId);
  if (!profile) return 0;
  const [searches, companies] = await Promise.all([
    planSearches(profile.data),
    suggestCompanies(profile.data).catch(() => []),
  ]);
  const db = getDb();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM sources WHERE auto = 1 AND profile_id = ?").run(profileId);
    const ins = db.prepare("INSERT INTO sources (kind, label, config, auto, profile_id) VALUES (?, ?, ?, 1, ?)");
    for (const s of searches) {
      ins.run("linkedin_search", `${s.keywords} · ${s.location || "anywhere"}${s.workplace ? ` · ${s.workplace}` : ""}`, JSON.stringify(s), profileId);
    }
    for (const c of companies) ins.run("company", c.name, JSON.stringify(c), profileId);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return searches.length + companies.length;
}

export function isRunning(): boolean {
  return !!g.__jobhuntRun;
}

/**
 * Start a discovery run in the background and return right away. The page polls latestRun() for progress.
 * Only one run at a time.
 */
export function startDiscovery(trigger: "resume" | "daily" | "manual", opts: { replan?: boolean } = {}): boolean {
  if (g.__jobhuntRun) return false;
  const db = getDb();
  // A run left "running" by a server restart is stale.
  db.prepare("UPDATE runs SET status = 'failed', finished_at = datetime('now') WHERE status = 'running'").run();
  const profileId = activeProfileId();
  if (profileId == null) return false;
  const runId = Number(
    db.prepare("INSERT INTO runs (trigger, progress, profile_id) VALUES (?, ?, ?)").run(trigger, JSON.stringify(emptyProgress()), profileId)
      .lastInsertRowid,
  );
  pinProfile(profileId);
  g.__jobhuntRun = discover(runId, profileId, opts.replan ?? false).finally(() => {
    g.__jobhuntRun = null;
    pinProfile(null);
  });
  return true;
}

/** Kick off the daily run if the last one finished long enough ago. Safe to call on every page load. */
export function maybeStartDailyRun() {
  if (g.__jobhuntRun || !getProfile()) return;
  const last = latestRun();
  if (!last) {
    // Profile exists but nothing has ever run (e.g. set up before automatic discovery): start now.
    startDiscovery("daily");
    return;
  }
  const hours = (Date.now() - Date.parse(last.startedAt.replace(" ", "T") + "Z")) / 3_600_000;
  if (hours >= DAILY_HOURS) startDiscovery("daily");
}

async function discover(runId: number, profileId: number, replan: boolean) {
  const db = getDb();
  const p = emptyProgress();
  const save = (status: RunRow["status"] = "running") =>
    db
      .prepare(`UPDATE runs SET progress = ?, status = ?, finished_at = CASE WHEN ? != 'running' THEN datetime('now') END WHERE id = ?`)
      .run(JSON.stringify(p), status, status, runId);

  try {
    const profile = getProfile(profileId);
    if (!profile) throw new Error("No profile");

    const mine = () => listSources(profileId).filter((s) => s.enabled);
    if (replan || !mine().some((s) => s.auto)) {
      p.step = "Planning where to look, from your profile";
      save();
      await regenerateAutoSearches(profileId);
    }
    const companies = mine().filter((s) => s.kind === "company");
    const searches = mine().filter((s) => s.kind === "linkedin_search");
    p.searchesTotal = searches.length;
    p.companiesTotal = companies.length;

    // A. Company career boards first: open APIs, no throttling, and every job works with Quick apply.
    const known = knownApplyUrls(profileId);
    const boardJobs: AtsJob[] = [];
    for (const c of companies) {
      p.step = `Checking ${c.config.name ?? c.label}'s job board`;
      save();
      try {
        const found = await findCompanyBoard({
          name: c.config.name ?? c.label,
          ats: (c.config.ats as AtsKind | null) ?? null,
          board: c.config.board ?? null,
        });
        if (found) {
          p.listingsSeen += found.jobs.length;
          const fresh = found.jobs.filter((j) => !known.has(j.applyUrl));
          // Large boards (hundreds of jobs) are screened in chunks so each pass stays quick.
          for (let i = 0; i < fresh.length; i += 250) boardJobs.push(...(await screenCards(profile.data, fresh.slice(i, i + 250))));
        }
        markSourceRun(c.id);
      } catch (e) {
        p.errors.push(`${c.label}: ${(e as Error).message}`);
      }
      p.companiesDone = (p.companiesDone ?? 0) + 1;
      save();
    }
    const toScore = boardJobs.slice(0, MAX_BOARD_JOBS_PER_RUN);
    for (const [i, j] of toScore.entries()) {
      p.step = `Scoring ${j.title} at ${j.company} (${i + 1} of ${toScore.length})`;
      save();
      const r = emptyReport();
      await ingestBoardJob(j, r);
      p.fromBoards = (p.fromBoards ?? 0) + r.resolved;
      p.onCompanySites += r.resolved;
      p.scored += r.scored;
      p.errors.push(...r.errors);
    }

    const boardSeen = p.listingsSeen;
    // 1. Collect search results from every search (a few pages each).
    const cards = new Map<string, Awaited<ReturnType<typeof runSearch>>[number]>();
    for (const s of searches) {
      p.step = `Searching LinkedIn: ${s.label}`;
      save();
      try {
        for (const c of await runSearch({ ...s.config, maxPages: Math.min(s.config.maxPages ?? 2, 2) })) cards.set(c.jobId, c);
        markSourceRun(s.id);
      } catch (e) {
        if (e instanceof ThrottledError) {
          p.throttled = true;
          p.searchesDone++;
          break;
        }
        p.errors.push(`${s.label}: ${(e as Error).message}`);
      }
      p.searchesDone++;
      p.listingsSeen = boardSeen + cards.size;
      save();
    }

    // 2. Skip listings we've seen before, then a quick screen on title/company/location.
    // A listing counts as seen once it has no job, or its job is already scored for this track.
    const seen = db.prepare(
      `SELECT 1 FROM listings l LEFT JOIN matches m ON m.job_id = l.job_id AND m.profile_id = ?
       WHERE l.source = 'linkedin' AND l.source_id = ? AND (l.job_id IS NULL OR m.job_id IS NOT NULL)`,
    );
    const fresh = [...cards.values()].filter((c) => !seen.get(profileId, c.jobId));
    p.step = `Screening ${fresh.length} new LinkedIn listings`;
    save();
    const worth = fresh.length ? await screenCards(profile.data, fresh) : [];

    // 3. Open each, find it on the company's site, score it.
    const toOpen = worth.slice(0, MAX_POSTINGS_PER_RUN);
    const cache: BoardCache = new Map();
    for (const c of toOpen) {
      if (p.throttled) break;
      p.step = `Checking ${c.title} at ${c.company} (${p.opened + 1} of ${toOpen.length})`;
      save();
      const r = await ingestLinkedInIds([c.jobId], [c], cache);
      p.opened++;
      p.onCompanySites += r.resolved;
      p.viaLinkedIn += r.viaLinkedIn;
      p.easyApplyOnly += r.notFound;
      p.scored += r.scored;
      if (r.throttled) p.throttled = true;
      p.errors.push(...r.errors.filter((e) => !e.startsWith("LinkedIn asked us")));
    }
    p.step = p.throttled ? "Paused: LinkedIn asked us to slow down. The rest are picked up next run." : "Done";
    save("done");
  } catch (e) {
    p.step = "Stopped";
    p.errors.push((e as Error).message);
    save("failed");
  }
}
