import "server-only";
import { getDb, parseJson } from "./db";
import { getProfile, pinProfile, activeProfileId } from "./profile";
import { planSearches, screenCards } from "./plan";
import { clearFoundVia, emptyReport, foundVia, ingestBoardJob, ingestLead, ingestLinkedInIds, knownApplyUrls, rescoreJob, staleMatches } from "./pipeline";
import { searchJobSites, SITE_NAMES } from "./sources/jobsites";
import { listSources, markSourceRun } from "./store";
import { runSearch } from "./sources/linkedin";
import { findCompanyBoard, suggestCompanies } from "./sources/companies";
import { careersJobs, describeCareersJob, rememberedCareers } from "./sources/careers";
import { detectAts } from "./ats/detect";
import { ThrottledError } from "./http";
import type { BoardCache } from "./ats/resolve";
import type { AtsJob, AtsKind } from "./ats/types";
import { emailAccount, lastEmailSync } from "./email";
import { ageDays } from "./jobfacts";
import { checkInbox, isCheckingInbox } from "./inbox";
import { kickDraftQueue } from "./apply/queue";

/** Most postings opened in one run. Keeps a run to roughly 10-15 minutes at LinkedIn's polite pace. */
const MAX_POSTINGS_PER_RUN = Number(process.env.JOBHUNT_MAX_PER_RUN ?? 40);
/** Most company-board jobs scored in one run. */
const MAX_BOARD_JOBS_PER_RUN = Number(process.env.JOBHUNT_MAX_BOARD_JOBS ?? 60);
const DAILY_HOURS = 20;
/** Board postings older than this are skipped: old postings rarely reply. */
const MAX_AGE_DAYS = Number(process.env.JOBHUNT_MAX_AGE_DAYS ?? 30);
/** Most jobs from other job sites (Remotive, The Muse...) scored in one run. */
const MAX_SITE_JOBS_PER_RUN = Number(process.env.JOBHUNT_MAX_SITE_JOBS ?? 50);
/** Most earlier matches rechecked per run after the person changes what they want. */
/** Most companies' own careers sites read per run (each opens a hidden browser window or calls their search). */
const MAX_CAREER_SITES_PER_RUN = Number(process.env.JOBHUNT_MAX_CAREER_SITES ?? 20);
/** Most jobs from companies' own careers sites scored per run. */
const MAX_CAREER_JOBS_PER_RUN = Number(process.env.JOBHUNT_MAX_CAREER_JOBS ?? 40);
const MAX_RECHECK_PER_RUN = Number(process.env.JOBHUNT_MAX_RECHECK ?? 60);

export type RunPhase = "email" | "planning" | "rechecking" | "boards" | "scoring" | "sites" | "linkedin" | "checking" | "done";

export interface RunProgress {
  step: string;
  /** Which stage the run is in, and how far through that stage. */
  phase?: RunPhase;
  phaseDone?: number;
  phaseTotal?: number;
  /** Newest first: short lines about what just happened. */
  log?: string[];
  companiesDone?: number;
  companiesTotal?: number;
  /** Jobs found directly on company boards (all can use Quick apply). */
  fromBoards?: number;
  /** Jobs found on companies' own careers sites. */
  fromCareers?: number;
  /** Jobs found on other job sites. */
  fromSites?: number;
  /** Earlier matches rechecked against new preferences. */
  rechecked?: number;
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
    clearFoundVia();
  });
  return true;
}

/** Kick off the daily run if the last one finished long enough ago. Safe to call on every page load. */
export function maybeStartDailyRun() {
  // Drafts waiting to be written (from "Start draft") pick up again after a restart.
  kickDraftQueue();
  // Between full searches, check the inbox about once an hour for replies and alerts.
  const mail = lastEmailSync();
  if (emailAccount() && !isCheckingInbox() && !g.__jobhuntRun && (!mail || Date.now() - Date.parse(mail.at) > 3_600_000)) {
    void checkInbox().catch(() => undefined);
  }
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
  const phase = (ph: RunPhase, total = 0) => {
    p.phase = ph;
    p.phaseDone = 0;
    p.phaseTotal = total;
  };
  const note = (line: string) => {
    p.log = [line, ...(p.log ?? [])].slice(0, 8);
  };
  const scoreLine = (jobId: number, title: string, company: string) => {
    const m = db.prepare("SELECT score FROM matches WHERE job_id = ? AND profile_id = ?").get(jobId, profileId) as { score: number } | undefined;
    if (!m) return;
    const word = m.score >= 75 ? "Strong match" : m.score >= 55 ? "Good match" : "Not a fit";
    note(`${word}: ${title} at ${company}`);
  };
  const save = (status: RunRow["status"] = "running") =>
    db
      .prepare(`UPDATE runs SET progress = ?, status = ?, finished_at = CASE WHEN ? != 'running' THEN datetime('now') END WHERE id = ?`)
      .run(JSON.stringify(p), status, status, runId);

  try {
    const profile = getProfile(profileId);
    if (!profile) throw new Error("No profile");

    // 0. Your inbox: job alerts and replies about applications.
    if (emailAccount()) {
      phase("email");
      foundVia("Email", runId);
      p.step = "Reading your inbox for job alerts and replies";
      save();
      const r = await checkInbox();
      note(
        r.error
          ? `Email: couldn't read it (${r.error})`
          : `Email: ${r.read} new, ${r.alerts} job alert${r.alerts === 1 ? "" : "s"}, ${r.updates.length} application update${r.updates.length === 1 ? "" : "s"}`,
      );
    }

    const mine = () => listSources(profileId).filter((s) => s.enabled);
    if (replan || !mine().some((s) => s.auto)) {
      phase("planning");
      p.step = "Picking companies and searches that fit your profile";
      save();
      const n = await regenerateAutoSearches(profileId);
      note(`Planned ${n} places to look`);
    }
    // What the person wants changed since some jobs were scored: recheck the best of those first.
    const stale = staleMatches(profileId, profile.prefs, MAX_RECHECK_PER_RUN);
    if (stale.length) {
      phase("rechecking", stale.length);
      for (const [i, jobId] of stale.entries()) {
        p.step = `Rechecking jobs against what you want now (${i + 1} of ${stale.length})`;
        if (i % 5 === 0) save();
        const r = emptyReport();
        await rescoreJob(jobId, r);
        p.rechecked = (p.rechecked ?? 0) + r.scored;
        p.phaseDone = i + 1;
      }
      note(`Rechecked ${p.rechecked ?? 0} earlier jobs against what you want now`);
    }

    const companies = mine().filter((s) => s.kind === "company");
    const searches = mine().filter((s) => s.kind === "linkedin_search");
    p.searchesTotal = searches.length;
    p.companiesTotal = companies.length;

    // A. Company career boards first: open APIs, no throttling, and every job works with Quick apply.
    const known = knownApplyUrls(profileId);
    const boardJobs: AtsJob[] = [];
    const careerJobs: AtsJob[] = [];
    let careerSites = 0;
    const roleWords = [...new Set(profile.data.targets.roles.map((r) => r.trim()).filter(Boolean))];
    const screenInto = async (into: AtsJob[], jobs: AtsJob[]) => {
      const fresh = jobs.filter((j) => {
        if (known.has(j.applyUrl)) return false;
        const age = ageDays(j.postedAt, null);
        return age == null || age <= MAX_AGE_DAYS;
      });
      // Large boards (hundreds of jobs) are screened in chunks so each pass stays quick.
      const before = into.length;
      for (let i = 0; i < fresh.length; i += 250) into.push(...(await screenCards(profile.data, fresh.slice(i, i + 250))));
      return into.length - before;
    };
    phase("boards", companies.length);
    for (const c of companies) {
      p.step = `Looking at ${c.config.name ?? c.label}'s job board`;
      foundVia(`${c.config.name ?? c.label}'s job board`, runId);
      save();
      try {
        const name = c.config.name ?? c.label;
        let found = await findCompanyBoard({ name, ats: (c.config.ats as AtsKind | null) ?? null, board: c.config.board ?? null });
        if (!found && careerSites < MAX_CAREER_SITES_PER_RUN && (c.config.careersUrl || rememberedCareers(name))) {
          // No open job board: read the company's own careers site, searching for the person's roles.
          careerSites++;
          p.step = `Searching ${name}'s careers site`;
          foundVia(`${name}'s careers site`, runId);
          save();
          const site = await careersJobs(name, c.config.careersUrl ?? null, roleWords).catch((e) => {
            note(`${name}: couldn't read their careers site (${(e as Error).message.split("\n")[0].slice(0, 80)})`);
            return null;
          });
          if (site?.board) {
            // Their careers page sends people to a job board we can read directly.
            const ref = detectAts(site.board);
            if (ref.board) found = await findCompanyBoard({ name, ats: ref.ats, board: ref.board });
          } else if (site) {
            p.listingsSeen += site.jobs.length;
            const kept = await screenInto(careerJobs, site.jobs);
            note(`${name} careers site: ${site.jobs.length} jobs for your roles, ${kept} worth a look`);
          }
        }
        if (found) {
          p.listingsSeen += found.jobs.length;
          const kept = await screenInto(boardJobs, found.jobs);
          note(`${name}: ${found.jobs.length} open jobs, ${kept} worth a look`);
        } else if (!rememberedCareers(name)) {
          note(`${name}: no job board we can read`);
        }
        markSourceRun(c.id);
      } catch (e) {
        p.errors.push(`${c.label}: ${(e as Error).message}`);
      }
      p.companiesDone = (p.companiesDone ?? 0) + 1;
      p.phaseDone = p.companiesDone;
      save();
    }
    // Newest first within each source, so fresh postings are scored before the cap.
    const byAge = (a: AtsJob, b: AtsJob) => (ageDays(a.postedAt, null) ?? 99) - (ageDays(b.postedAt, null) ?? 99);
    const toScore = [
      ...boardJobs.sort(byAge).slice(0, MAX_BOARD_JOBS_PER_RUN),
      ...careerJobs.sort(byAge).slice(0, MAX_CAREER_JOBS_PER_RUN),
    ];
    phase("scoring", toScore.length);
    for (const [i, j0] of toScore.entries()) {
      const fromCareers = j0.ats === "workday" || j0.ats === "oracle" || j0.ats === "external";
      p.step = `Reading ${j0.title} at ${j0.company}`;
      foundVia(`${j0.company}'s ${fromCareers ? "careers site" : "job board"}`, runId);
      save();
      const j = fromCareers ? await describeCareersJob(j0).catch(() => j0) : j0;
      const r = emptyReport();
      const id = await ingestBoardJob(j, r);
      if (fromCareers) p.fromCareers = (p.fromCareers ?? 0) + 1;
      p.phaseDone = i + 1;
      scoreLine(id, j.title, j.company);
      if (!fromCareers) p.fromBoards = (p.fromBoards ?? 0) + r.resolved;
      p.onCompanySites += r.resolved;
      p.scored += r.scored;
      p.errors.push(...r.errors);
    }

    // B. Other job sites with open feeds: mostly remote boards, where LinkedIn's logged-out search is weakest.
    const t = profile.data.targets;
    const remoteOk = t.remote !== "onsite_only";
    const words = [...new Set([...t.roles, ...searches.map((x) => x.config.keywords as string)].map((w) => w.trim()).filter(Boolean))];
    phase("sites", 1);
    p.step = "Searching remote job sites and The Muse";
    save();
    const leads = await searchJobSites(words, {
      remote: remoteOk,
      places: t.locations.filter((l) => !/remote/i.test(l)).map((l) => l.trim()),
      onSite: (site, n, err) => note(err ? `${SITE_NAMES[site] ?? site}: couldn't reach it` : `${SITE_NAMES[site] ?? site}: ${n} jobs`),
    });
    p.listingsSeen += leads.length;
    const seenLead = db.prepare(
      `SELECT 1 FROM listings l JOIN matches m ON m.job_id = l.job_id AND m.profile_id = ? WHERE l.source = ? AND l.source_id = ?`,
    );
    const freshLeads = leads.filter((l) => {
      const age = ageDays(l.postedAt, null);
      return (age == null || age <= MAX_AGE_DAYS) && !seenLead.get(profileId, l.site, l.id);
    });
    const goodLeads: typeof freshLeads = [];
    for (let i = 0; i < freshLeads.length; i += 250) goodLeads.push(...(await screenCards(profile.data, freshLeads.slice(i, i + 250))));
    // Newest first: recent postings get replies.
    goodLeads.sort((a, b) => (ageDays(a.postedAt, null) ?? 99) - (ageDays(b.postedAt, null) ?? 99));
    const siteJobs = goodLeads.slice(0, MAX_SITE_JOBS_PER_RUN);
    note(`Job sites: ${leads.length} found, ${goodLeads.length} worth a look`);
    phase("sites", siteJobs.length);
    const siteCache: BoardCache = new Map();
    for (const [i, l] of siteJobs.entries()) {
      p.step = `Reading ${l.title} at ${l.company} (${SITE_NAMES[l.site] ?? l.site})`;
      foundVia(`${SITE_NAMES[l.site] ?? l.site}`, runId);
      save();
      const r = emptyReport();
      const id = await ingestLead(l, r, siteCache).catch((e) => {
        p.errors.push(`${l.title} at ${l.company}: ${(e as Error).message}`);
        return null;
      });
      if (id) scoreLine(id, l.title, l.company);
      p.fromSites = (p.fromSites ?? 0) + (r.new ? 1 : 0);
      p.scored += r.scored;
      p.phaseDone = i + 1;
    }

    const boardSeen = p.listingsSeen;
    // 1. Collect search results from every search (a few pages each).
    const cards = new Map<string, Awaited<ReturnType<typeof runSearch>>[number]>();
    const cardFrom = new Map<string, string>();
    phase("linkedin", searches.length);
    for (const s of searches) {
      p.step = `Searching LinkedIn for ${s.label}`;
      save();
      try {
        // The past week, not just the past day: most good postings stay open for weeks.
        for (const c of await runSearch({ ...s.config, postedWithin: s.config.postedWithin ?? 7 * 86400, maxPages: Math.min(s.config.maxPages ?? 3, 3) })) {
          if (!cards.has(c.jobId)) cardFrom.set(c.jobId, s.label);
          cards.set(c.jobId, c);
        }
        markSourceRun(s.id);
      } catch (e) {
        if (e instanceof ThrottledError) {
          p.throttled = true;
          p.searchesDone++;
          note("LinkedIn asked us to slow down, so we stopped searching there");
          break;
        }
        p.errors.push(`${s.label}: ${(e as Error).message}`);
      }
      p.searchesDone++;
      p.phaseDone = p.searchesDone;
      p.listingsSeen = boardSeen + cards.size;
      note(`LinkedIn: ${cards.size} listings so far`);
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
    phase("checking", toOpen.length);
    for (const c of toOpen) {
      if (p.throttled) break;
      p.step = `Finding ${c.title} at ${c.company} on their own site`;
      foundVia(`LinkedIn search: ${cardFrom.get(c.jobId) ?? "jobs"}`, runId);
      save();
      const r = await ingestLinkedInIds([c.jobId], [c], cache);
      p.opened++;
      p.phaseDone = p.opened;
      const row = db.prepare("SELECT job_id FROM listings WHERE source = 'linkedin' AND source_id = ?").get(c.jobId) as { job_id: number | null } | undefined;
      if (row?.job_id) scoreLine(row.job_id, c.title, c.company);
      else if (r.notFound) note(`Skipped ${c.title} at ${c.company}: LinkedIn Easy Apply only`);
      p.onCompanySites += r.resolved;
      p.viaLinkedIn += r.viaLinkedIn;
      p.easyApplyOnly += r.notFound;
      p.scored += r.scored;
      if (r.throttled) p.throttled = true;
      p.errors.push(...r.errors.filter((e) => !e.startsWith("LinkedIn asked us")));
    }
    phase("done");
    p.step = p.throttled ? "Paused: LinkedIn asked us to slow down. The rest are picked up next run." : "Done";
    save("done");
  } catch (e) {
    p.step = "Stopped";
    p.errors.push((e as Error).message);
    save("failed");
  }
}
