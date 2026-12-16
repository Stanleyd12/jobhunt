import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listApplications, sentToday, STATUSES } from "@/lib/store";
import { setStatus } from "./actions";
import { DAILY_CAP } from "@/lib/apply";
import { maybeStartDailyRun } from "@/lib/discovery";
import { ScoreBadge, StatusPill } from "@/components/ScoreBadge";

export const dynamic = "force-dynamic";


export default function TrackerPage() {
  const profile = getProfile();
  if (!profile) {
    return (
      <div className="card mx-auto max-w-xl text-center">
        <h1 className="text-2xl font-semibold">Welcome</h1>
        <p className="mt-2 text-stone-600">
          Upload your resume and say what you&apos;re after. The app does the searching, finds each job on the company&apos;s own
          site, and ranks them by how well they fit you.
        </p>
        <Link href="/profile" className="btn mt-5">
          Upload resume
        </Link>
      </div>
    );
  }

  maybeStartDailyRun();
  const apps = listApplications(profile.id);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, apps.filter((a) => a.status === s).length]));
  const today = sentToday(profile.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Your applications</h1>
          <p className="text-sm text-stone-600">
            {today} of {DAILY_CAP} sent in the last 24 hours.
          </p>
        </div>
        <Link href="/jobs" className="btn">
          Find jobs
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["sent", "interview", "offer", "rejected"] as const).map((s) => (
          <div key={s} className="card py-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">{s}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{counts[s]}</div>
          </div>
        ))}
      </div>

      {apps.length === 0 ? (
        <div className="card text-center text-stone-600">
          No applications yet. Go to <Link href="/jobs" className="underline">Jobs</Link> to start.
        </div>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-5 py-3">Job</th>
                <th className="px-3 py-3">Fit</th>
                <th className="px-3 py-3">Sent</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-5 py-3">Update</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id} className="border-b border-stone-100 last:border-0">
                  <td className="px-5 py-3">
                    <a href={a.applyUrl} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                      {a.title}
                    </a>
                    <div className="text-stone-500">
                      {a.company}
                      {a.location ? ` · ${a.location}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <ScoreBadge score={a.score} />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-stone-600">{a.sentAt ? a.sentAt.slice(0, 10) : "—"}</td>
                  <td className="px-3 py-3">
                    <StatusPill status={a.status} />
                  </td>
                  <td className="px-5 py-3">
                    <form action={setStatus} className="flex gap-2">
                      <input type="hidden" name="jobId" value={a.jobId} />
                      <select name="status" defaultValue={a.status} className="input w-auto py-1">
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button className="btn-ghost py-1">Save</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
