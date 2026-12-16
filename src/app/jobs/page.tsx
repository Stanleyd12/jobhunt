import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listFeed, unresolvedCount } from "@/lib/store";
import { dismiss, findJobsNow, markApplied, rescore, setPreferences } from "../actions";
import { latestRun, maybeStartDailyRun } from "@/lib/discovery";
import { AutoRefresh } from "@/components/RunStatus";
import { quickApply } from "../apply/actions";
import { ActionForm } from "@/components/ActionForm";
import { ScoreBadge, StatusPill } from "@/components/ScoreBadge";

export const dynamic = "force-dynamic";

const ATS_LABEL: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workable: "Workable",
  smartrecruiters: "SmartRecruiters",
  workday: "Workday",
  linkedin: "the company site via LinkedIn",
  other: "Company site",
};

export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const profile = getProfile();
  if (!profile) {
    return (
      <p>
        <Link href="/profile" className="underline">
          Upload your resume
        </Link>{" "}
        first.
      </p>
    );
  }
  maybeStartDailyRun();
  const run = latestRun();
  const running = run?.status === "running";
  const sp = await searchParams;
  const min = Number(sp.min ?? 50);
  const jobs = listFeed(profile.id, min);
  const unresolved = unresolvedCount();
  const justSent = sp.sent === "1";
  const t = profile.data.targets;
  const vagueTargets = t.industries_preferred.length === 0 && t.interests.length === 0 && !t.min_salary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Jobs that fit</h1>
          <p className="text-sm text-stone-600">
            Every job here links to the company&apos;s own posting, never LinkedIn Easy Apply.{" "}
            {unresolved > 0 && `${unresolved} Easy Apply-only listing(s) are hidden.`}
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          {[0, 50, 70].map((m) => (
            <Link key={m} href={`/jobs?min=${m}`} className={m === min ? "btn py-1" : "btn-ghost py-1"}>
              {m === 0 ? "All" : `${m}%+`}
            </Link>
          ))}
        </div>
      </div>

      {justSent && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
          Sent. It&apos;s on your <Link href="/" className="underline">tracker</Link>. On to the next one.
        </div>
      )}

      <details className="card" open={vagueTargets}>
        <summary className="cursor-pointer font-medium">
          {vagueTargets ? "Tell me what you want so I can search better" : "Change what you're looking for"}
        </summary>
        <p className="mt-2 text-sm text-stone-600">
          Plain words are fine: industries, places, pay, remote or not, anything to avoid. No need to upload your resume again.
        </p>
        <ActionForm action={setPreferences} submitLabel="Update and search again" pendingLabel="Updating…">
          <textarea
            name="wants"
            rows={3}
            className="input mt-2 w-full"
            placeholder="e.g. Python roles in music tech, entertainment or fitness, not finance. $120K+. Remote or hybrid in Tampa, Miami, NYC or San Diego. Not Orlando."
          />
        </ActionForm>
      </details>

      <AutoRefresh active={running} />
      {running && run ? (
        <div className="card flex items-start gap-3 border-sky-200 bg-sky-50">
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-sky-500" />
          <div className="text-sm">
            <div className="font-medium">Finding jobs for you</div>
            <div className="text-stone-700">{run.progress.step}</div>
            <div className="mt-1 text-xs text-stone-500">
              {run.progress.searchesDone}/{run.progress.searchesTotal} searches · {run.progress.listingsSeen} listings seen ·{" "}
              {run.progress.onCompanySites} found on company sites · {run.progress.scored} scored. Jobs show up below as they&apos;re
              scored; LinkedIn is read slowly on purpose, so a full run takes 10 to 15 minutes.
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-3">
          <ActionForm action={findJobsNow} submitLabel="Find new jobs now" pendingLabel="Starting…" className="-mt-3" />
          <ActionForm action={rescore} submitLabel="Rescore" pendingLabel="Scoring…" submitClassName="btn-ghost" className="-mt-3" />
          {run && (
            <p className="text-xs text-stone-500">
              Last search {run.finishedAt ?? run.startedAt} UTC: {run.progress.listingsSeen} listings seen, {run.progress.opened} checked,{" "}
              {run.progress.onCompanySites} matched to a company posting, {run.progress.viaLinkedIn ?? 0} with a company-site link,{" "}
              {run.progress.easyApplyOnly ?? 0} Easy Apply only (skipped).
              {run.progress.throttled && " LinkedIn asked us to slow down, so the run stopped early; it picks up where it left off next time."}
              {run.progress.errors.length > 0 && ` ${run.progress.errors.length} problem(s), e.g. ${run.progress.errors[0]}`} It runs again by
              itself once a day while the app is open.
            </p>
          )}
        </div>
      )}

      {jobs.length === 0 && !running && (
        <div className="card text-center text-stone-600">
          No matching jobs yet. Press <strong>Find new jobs now</strong>, or lower the filter to see weaker matches.
        </div>
      )}

      <ul className="space-y-4">
        {jobs.map((j) => (
          <li key={j.id} className="card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{j.title}</h2>
                <p className="text-sm text-stone-600">
                  {j.company}
                  {j.location ? ` · ${j.location}` : ""}
                  {j.remote ? " · Remote" : ""}
                  {j.salary ? ` · ${j.salary}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {j.applicationStatus && <StatusPill status={j.applicationStatus} />}
                <ScoreBadge score={j.score} />
              </div>
            </div>

            {j.summary && <p className="mt-3 text-sm">{j.summary}</p>}
            {(j.reasons.length > 0 || j.gaps.length > 0) && (
              <div className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
                <ul className="space-y-1">
                  {j.reasons.map((r) => (
                    <li key={r} className="text-emerald-800">
                      ✓ {r}
                    </li>
                  ))}
                </ul>
                <ul className="space-y-1">
                  {[...j.dealbreakers.map((d) => `Deal breaker: ${d}`), ...j.gaps].map((g) => (
                    <li key={g} className="text-amber-800">
                      △ {g}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              {j.applicationStatus === "drafted" ? (
                <Link href={`/apply/${j.id}`} className="btn">
                  Review draft
                </Link>
              ) : !j.applicationStatus && j.ats === "linkedin" ? (
                <span className="text-xs text-stone-500">
                  Quick apply can&apos;t fill this one yet: open it, then press Apply to go to the company&apos;s form.
                </span>
              ) : !j.applicationStatus ? (
                <ActionForm action={quickApply} submitLabel="Quick apply" pendingLabel="Drafting…" className="-mt-3">
                  <input type="hidden" name="jobId" value={j.id} />
                </ActionForm>
              ) : null}
              <a href={j.applyUrl} target="_blank" rel="noreferrer" className="btn-ghost">
                Open on {ATS_LABEL[j.ats] ?? "company site"} ↗
              </a>
              {!j.applicationStatus && (
                <form action={markApplied}>
                  <input type="hidden" name="jobId" value={j.id} />
                  <button className="btn-ghost">I applied</button>
                </form>
              )}
              <form action={dismiss}>
                <input type="hidden" name="jobId" value={j.id} />
                <button className="btn-ghost text-stone-500">Not for me</button>
              </form>
              {j.linkedinUrl && (
                <a href={j.linkedinUrl} target="_blank" rel="noreferrer" className="ml-auto text-xs text-stone-500 underline">
                  Found on LinkedIn
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
