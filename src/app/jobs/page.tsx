import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listFeed, unresolvedCount } from "@/lib/store";
import { dismiss, markApplied, rescore } from "../actions";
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
  const sp = await searchParams;
  const min = Number(sp.min ?? 60);
  const jobs = listFeed(profile.id, min);
  const unresolved = unresolvedCount();
  const justSent = sp.sent === "1";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Jobs that fit</h1>
          <p className="text-sm text-stone-600">
            Every job here links to the company&apos;s own posting. {unresolved > 0 && `${unresolved} LinkedIn listing(s) had no company posting and are hidden.`}
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          {[0, 60, 75].map((m) => (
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

      <ActionForm action={rescore} submitLabel="Score new jobs" pendingLabel="Scoring…" submitClassName="btn-ghost" />

      {jobs.length === 0 && (
        <div className="card text-center text-stone-600">
          Nothing here yet. Add a LinkedIn search on <Link href="/sources" className="underline">Sources</Link> and run it.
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
