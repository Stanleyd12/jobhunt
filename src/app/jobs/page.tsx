import { canQuickApply } from "@/lib/ats/types";
import Link from "next/link";
import { Suspense } from "react";
import { getProfile } from "@/lib/profile";
import { applyFilter, DEFAULT_FILTER, filterFromParams, hiddenBy, listFeed, topPlaces, type FeedFilter } from "@/lib/store";
import { FilterBar } from "@/components/FilterBar";
import { explainMatch } from "@/lib/strength";
import { ageLabel, placeLine } from "@/lib/jobfacts";
import { dismiss, markApplied, setPreferences, startDraft, startDrafts } from "../actions";
import { AutoRefresh } from "@/components/RunStatus";
import { maybeStartDailyRun } from "@/lib/discovery";
import { ActionForm } from "@/components/ActionForm";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { RunBanner } from "@/components/RunBanner";
import { SpeakBox } from "@/components/SpeakBox";

export const dynamic = "force-dynamic";

const DAYS_WORD: Record<number, string> = { 1: "a day", 3: "3 days", 7: "a week", 14: "2 weeks", 30: "a month" };
const PAST_WORD: Record<number, string> = { 1: "past day", 3: "past 3 days", 7: "past week", 14: "past 2 weeks", 30: "past month" };
const WHERE_WORD = { remote: "remote", hybrid: "hybrid", onsite: "on-site", "": "" };

/** Plain words for what each filter hides, and the URL param that turns it off. */
function hiddenWords(key: string, n: number, f: FeedFilter): { text: string; param: string; off: string } {
  const jobs = `${n} job${n === 1 ? "" : "s"}`;
  switch (key) {
    case "days":
      return { text: `${jobs} posted more than ${DAYS_WORD[f.days] ?? `${f.days} days`} ago`, param: "days", off: "0" };
    case "where":
      return { text: `${jobs} that aren't ${WHERE_WORD[f.where]}`, param: "where", off: "" };
    case "place":
      return { text: `${jobs} outside ${f.place}`, param: "place", off: "" };
    case "pay":
      return { text: `${jobs} paying under $${Math.round(f.pay / 1000)}K`, param: "pay", off: "" };
    case "paid":
      return { text: `${jobs} that don't list pay`, param: "paid", off: "" };
    case "quick":
      return { text: `${jobs} you apply to on their own site`, param: "quick", off: "" };
    default:
      return { text: `${jobs} found by earlier searches`, param: "new", off: "" };
  }
}

function hrefWithout(sp: Record<string, string | string[] | undefined>, param: string, value: string) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== param) next.set(k, v);
  if (value) next.set(param, value);
  return `/jobs${next.size ? `?${next}` : ""}`;
}

function shortDate(sql: string | null) {
  if (!sql) return "";
  const d = new Date(sql.replace(" ", "T") + (sql.includes("T") ? "" : "Z"));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const profile = getProfile();
  if (!profile) {
    return (
      <p>
        <Link href="/" className="link">
          Make your profile
        </Link>{" "}
        first.
      </p>
    );
  }
  maybeStartDailyRun();
  const sp = await searchParams;
  const min = sp.min === undefined || sp.min === "" ? 50 : Number(sp.min);
  const filter = filterFromParams(sp);
  // Jobs you already applied to live on Home, so this list is only what is still open to you.
  const open = listFeed(profile.id, min).filter((j) => !j.applicationStatus || j.applicationStatus === "drafted");
  const jobs = applyFilter(open, filter);
  const hidden = hiddenBy(open, filter);
  const tangled = open.length - jobs.length - hidden.reduce((n, h) => n + h.count, 0);
  const staleCount = open.filter((j) => j.outdated).length;
  const writing = open.some((j) => j.draftState === "queued" || j.draftState === "drafting");
  // "Start drafts for all": jobs shown that Quick apply can fill and that aren't drafted yet.
  const draftable = jobs.filter((j) => !j.applicationStatus && canQuickApply(j.ats)).slice(0, 25);
  const t = profile.data.targets;
  const vague = t.industries_preferred.length === 0 && t.interests.length === 0 && !t.min_salary;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{profile.data.track}</p>
          <h1 className="mt-1 text-4xl font-semibold">Jobs for you</h1>
        </div>
      </div>

      <RunBanner />

      <details className="card" open={vague}>
        <summary className="cursor-pointer list-none font-medium">
          {vague ? "Tell me what you want, so I can search better" : "Change what you're looking for"}
          <span className="ml-2 text-muted">▾</span>
        </summary>
        <ActionForm action={setPreferences} submitLabel="Update and search again" pendingLabel="Updating…" className="mt-3">
          <SpeakBox
            name="wants"
            rows={3}
            placeholder="e.g. Music tech, entertainment or fitness, not finance. $120K+. Remote or hybrid in Tampa, Miami, NYC or San Diego."
          />
        </ActionForm>
      </details>

      <Suspense>
        <FilterBar places={topPlaces(open)} defaults={{ sort: "best", days: String(DEFAULT_FILTER.days), where: "", place: "", pay: "", min: "", new: "" }} />
      </Suspense>

      <details className="text-sm">
        <summary className="cursor-pointer text-ink-2">
          How matching works: <span className="font-semibold text-teal">Strong</span>, <span className="font-semibold text-amber-ink">Good</span> and{" "}
          <span className="font-semibold text-muted">Long shot</span>
        </summary>
        <div className="mt-2 max-w-3xl space-y-1.5 rounded-xl bg-paper-2 p-4 text-ink-2">
          <p>Claude reads each posting next to your profile and gives a fit score from 0 to 100: your skills and years against what they ask for, the level, the place and pay against what you want, and the industry.</p>
          <p>
            <strong className="text-teal">Strong match</strong> is 75 or more, <strong className="text-amber-ink">Good match</strong> is 55 to 74, and{" "}
            <strong>Long shot</strong> is below 55.
          </p>
          <p>A job also becomes a long shot if it hits one of your deal breakers, and drops one level if it was posted more than 3 weeks ago, since old postings rarely reply.</p>
          <p>Press &quot;Why?&quot; on any job to see its score and what held it back.</p>
        </div>
      </details>

      {/* Say plainly what's showing and what the filters hide, with one tap to show each group. */}
      <div className="rounded-xl bg-paper-2 px-4 py-3 text-sm">
        <p className="font-medium text-ink">
          Showing {jobs.length} of {open.length} job{open.length === 1 ? "" : "s"}
          {filter.days ? `, posted in the ${PAST_WORD[filter.days] ?? `past ${filter.days} days`}` : ""}
          {filter.where ? `, ${WHERE_WORD[filter.where]}` : ""}
          {filter.place ? `, in ${filter.place}` : ""}.
        </p>
        {hidden.length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-ink-2">
            {hidden.map((h) => {
              const w = hiddenWords(h.key, h.count, filter);
              return (
                <li key={h.key}>
                  Hidden: {w.text}.{" "}
                  <Link href={hrefWithout(sp, w.param, w.off)} className="link" scroll={false}>
                    Show them
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {tangled > 0 && (
          <p className="mt-1.5 text-ink-2">
            {tangled} more {tangled === 1 ? "is" : "are"} hidden by more than one filter.{" "}
            <Link href="/jobs?days=0" className="link" scroll={false}>
              Clear all filters
            </Link>
          </p>
        )}
        {staleCount > 0 && (
          <p className="mt-1.5 text-amber-ink">
            {staleCount} job{staleCount === 1 ? " was" : "s were"} matched against what you wanted before your last change. The next search rechecks them first.
          </p>
        )}
      </div>

      <AutoRefresh active={writing} everyMs={5000} />
      {draftable.length > 1 && (
        <form action={startDrafts} className="flex flex-wrap items-center gap-3 text-sm">
          <input type="hidden" name="jobIds" value={draftable.map((j) => j.id).join(",")} />
          <button className="btn-ghost">Start drafts for all {draftable.length} shown</button>
          <span className="text-muted">They&apos;re written in the background and wait in Drafts. Nothing is sent.</span>
        </form>
      )}

      {jobs.length === 0 ? (
        <div className="card text-sm text-ink-2">
          No jobs match these filters. Try a longer time range or{" "}
          <Link href="/jobs?days=0&min=0" className="link">
            show everything
          </Link>
          .
        </div>
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <li key={j.id} className="card flex flex-wrap items-start gap-4">
              <Monogram name={j.company} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                  <div className="min-w-0">
                    <Link href={`/apply/${j.id}`} className="text-lg font-semibold hover:underline">
                      {j.title}
                    </Link>
                    <p className="text-sm text-muted">
                      {j.company}
                      {ageLabel(j.age) ? ` · ${ageLabel(j.age)}` : ""}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      {j.isNew && <span className="chip chip-good">New</span>}
                      {j.foundVia && (
                        <span>
                          Found on {j.foundVia}
                          {j.foundAt ? `, ${shortDate(j.foundAt)}` : ""}
                        </span>
                      )}
                      {j.outdated && <span className="text-amber-ink">Matched to your old preferences, rechecking</span>}
                    </p>
                  </div>
                  {/* The two things people decide on first: pay and place. */}
                  <div className="text-right">
                    {j.pay ? (
                      <p className="serif text-2xl leading-none font-semibold text-ink">{j.pay.label}</p>
                    ) : (
                      <p className="text-sm text-muted">Pay not listed</p>
                    )}
                    <p className="mt-1.5 text-sm font-medium text-ink-2">
                      {placeLine(j.location, j.workplace) || "Location not listed"}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {j.applicationStatus && <StatusPill status={j.applicationStatus} />}
                  <FitMeter score={j.score} dealbreakers={j.dealbreakers.length} postedAt={j.postedAt} />
                  {j.score != null && (
                    <details className="text-sm open:basis-full">
                      <summary className="link w-fit cursor-pointer list-none">Why?</summary>
                      <ul className="mt-2 max-w-2xl space-y-1 rounded-xl bg-paper-2 p-3 text-ink-2">
                        {explainMatch(j).map((l) => (
                          <li key={l}>{l}</li>
                        ))}
                        {j.reasons.slice(0, 3).map((r) => (
                          <li key={r} className="text-teal">
                            ✓ {r}
                          </li>
                        ))}
                        {j.gaps.slice(0, 3).map((g) => (
                          <li key={g} className="text-amber-ink">
                            – {g}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                {j.summary && <p className="mt-2 text-sm text-ink-2">{j.summary}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {j.applicationStatus === "drafted" && (j.draftState === "queued" || j.draftState === "drafting") ? (
                    <span className="chip chip-good">{j.draftState === "drafting" ? "Writing the draft…" : "In line for a draft…"}</span>
                  ) : j.applicationStatus === "drafted" && j.draftState === "failed" ? (
                    <Link href={`/apply/${j.id}`} className="btn-ghost text-tang-dark">
                      Draft didn&apos;t work, open it
                    </Link>
                  ) : j.applicationStatus === "drafted" && canQuickApply(j.ats) ? (
                    <Link href={`/apply/${j.id}`} className="btn">
                      Finish application
                    </Link>
                  ) : j.applicationStatus === "drafted" ? (
                    <a href={j.applyUrl} target="_blank" rel="noreferrer" className="btn">
                      Apply on their site ↗
                    </a>
                  ) : !j.applicationStatus && canQuickApply(j.ats) ? (
                    <>
                      <Link href={`/apply/${j.id}`} className="btn">
                        Quick apply
                      </Link>
                      <form action={startDraft}>
                        <input type="hidden" name="jobId" value={j.id} />
                        <button className="btn-ghost" title="Writes the draft in the background and saves it to Drafts">
                          Start draft
                        </button>
                      </form>
                    </>
                  ) : !j.applicationStatus ? (
                    <>
                      <a href={j.applyUrl} target="_blank" rel="noreferrer" className="btn">
                        Apply on their site ↗
                      </a>
                      <form action={startDraft}>
                        <input type="hidden" name="jobId" value={j.id} />
                        <button className="btn-ghost">Save to drafts</button>
                      </form>
                    </>
                  ) : null}
                  {!j.applicationStatus && (
                    <form action={markApplied}>
                      <input type="hidden" name="jobId" value={j.id} />
                      <button className="btn-ghost">I applied</button>
                    </form>
                  )}
                  <form action={dismiss}>
                    <input type="hidden" name="jobId" value={j.id} />
                    <button className="btn-ghost text-muted">Not for me</button>
                  </form>
                  <a href={j.applyUrl} target="_blank" rel="noreferrer" className="link ml-auto">
                    Posting ↗
                  </a>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
