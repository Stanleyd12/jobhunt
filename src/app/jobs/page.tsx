import Link from "next/link";
import { Suspense } from "react";
import { getProfile } from "@/lib/profile";
import { applyFilter, DEFAULT_FILTER, filterFromParams, listFeed, topPlaces } from "@/lib/store";
import { FilterBar } from "@/components/FilterBar";
import { explainMatch } from "@/lib/strength";
import { ageLabel, placeLine } from "@/lib/jobfacts";
import { dismiss, markApplied, setPreferences } from "../actions";
import { maybeStartDailyRun } from "@/lib/discovery";
import { ActionForm } from "@/components/ActionForm";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { RunBanner } from "@/components/RunBanner";
import { SpeakBox } from "@/components/SpeakBox";

export const dynamic = "force-dynamic";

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
        <FilterBar places={topPlaces(open)} defaults={{ sort: "best", days: String(DEFAULT_FILTER.days), where: "", place: "", pay: "", min: "" }} />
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

      <p className="text-sm text-muted">
        {jobs.length} job{jobs.length === 1 ? "" : "s"}
        {open.length > jobs.length ? ` (${open.length - jobs.length} hidden by filters)` : ""}
      </p>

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
                  {j.applicationStatus === "drafted" ? (
                    <Link href={`/apply/${j.id}`} className="btn">
                      Finish application
                    </Link>
                  ) : !j.applicationStatus && j.ats !== "linkedin" ? (
                    <Link href={`/apply/${j.id}`} className="btn">
                      Quick apply
                    </Link>
                  ) : !j.applicationStatus ? (
                    <a href={j.applyUrl} target="_blank" rel="noreferrer" className="btn">
                      Apply on their site ↗
                    </a>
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
