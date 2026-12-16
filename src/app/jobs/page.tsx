import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listFeed } from "@/lib/store";
import { dismiss, markApplied, setPreferences } from "../actions";
import { maybeStartDailyRun } from "@/lib/discovery";
import { ActionForm } from "@/components/ActionForm";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { RunBanner } from "@/components/RunBanner";
import { SpeakBox } from "@/components/SpeakBox";

export const dynamic = "force-dynamic";

const FILTERS = [
  { min: 70, label: "Best" },
  { min: 50, label: "Good" },
  { min: 0, label: "Everything" },
];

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
  const min = Number(sp.min ?? 50);
  // Jobs you already applied to live on Home, so this list is only what is still open to you.
  const jobs = listFeed(profile.id, min).filter((j) => !j.applicationStatus || j.applicationStatus === "drafted");
  const t = profile.data.targets;
  const vague = t.industries_preferred.length === 0 && t.interests.length === 0 && !t.min_salary;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{profile.data.track}</p>
          <h1 className="mt-1 text-4xl font-semibold">Jobs for you</h1>
        </div>
        <div className="flex rounded-full border border-line p-1 text-sm">
          {FILTERS.map((f) => (
            <Link
              key={f.min}
              href={`/jobs?min=${f.min}`}
              className={`rounded-full px-4 py-1.5 ${f.min === min ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2"}`}
            >
              {f.label}
            </Link>
          ))}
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

      {jobs.length === 0 ? (
        <div className="card text-sm text-ink-2">
          No jobs here yet. I&apos;m searching in the background, or try{" "}
          <Link href="/jobs?min=0" className="link">
            Everything
          </Link>
          .
        </div>
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <li key={j.id} className="card flex flex-wrap items-start gap-4">
              <Monogram name={j.company} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Link href={`/apply/${j.id}`} className="text-lg font-semibold hover:underline">
                      {j.title}
                    </Link>
                    <p className="text-sm text-muted">
                      {j.company}
                      {j.location ? ` · ${j.location}` : ""}
                      {j.salary ? ` · ${j.salary}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {j.applicationStatus && <StatusPill status={j.applicationStatus} />}
                    <FitMeter score={j.score} dealbreakers={j.dealbreakers.length} postedAt={j.postedAt} />
                  </div>
                </div>
                {j.summary && <p className="mt-2 text-sm text-ink-2">{j.summary}</p>}
                {j.gaps[0] && <p className="mt-1 text-xs text-amber-ink">To raise your odds: {j.gaps[0]}</p>}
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
