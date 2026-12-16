import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listApplied, STATUS_WORD, type AppliedRow } from "@/lib/applied";
import { placeLine, shortDay } from "@/lib/jobfacts";
import { Monogram, StatusPill } from "@/components/ScoreBadge";
import { deleteDraft } from "../actions";

export const dynamic = "force-dynamic";

const FILTERS = [
  { v: "", label: "All" },
  { v: "waiting", label: "Waiting", match: (a: AppliedRow) => a.status === "sent" || a.status === "viewed" },
  { v: "interview", label: "Interviews", match: (a: AppliedRow) => a.status === "interview" || a.status === "offer" },
  { v: "closed", label: "Closed", match: (a: AppliedRow) => ["rejected", "withdrawn", "ghosted"].includes(a.status) },
];

export default async function AppliedPage({ searchParams }: PageProps<"/applied">) {
  const profile = getProfile();
  if (!profile) {
    return (
      <Link href="/" className="link">
        Make your profile first
      </Link>
    );
  }
  const sp = await searchParams;
  const tab = sp.tab === "drafts" ? "drafts" : "sent";
  const show = typeof sp.show === "string" ? sp.show : "";
  const sent = listApplied(profile.id, "sent");
  const drafts = listApplied(profile.id, "drafts");
  const f = FILTERS.find((x) => x.v === show && x.match);
  const rows = tab === "drafts" ? drafts : f?.match ? sent.filter(f.match) : sent;

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">{profile.data.track}</p>
        <h1 className="mt-1 text-4xl font-semibold">Your applications</h1>
        <p className="mt-1 text-sm text-muted">Everything you sent, where it stands, and any emails about it.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line p-1 text-sm">
          <Link href="/applied" className={`rounded-full px-3.5 py-1.5 ${tab === "sent" ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2"}`}>
            Sent ({sent.length})
          </Link>
          <Link href="/applied?tab=drafts" className={`rounded-full px-3.5 py-1.5 ${tab === "drafts" ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2"}`}>
            Drafts ({drafts.length})
          </Link>
        </div>
        {tab === "sent" && (
          <div className="flex rounded-full border border-line p-1 text-sm">
            {FILTERS.map((x) => (
              <Link
                key={x.v}
                href={x.v ? `/applied?show=${x.v}` : "/applied"}
                className={`rounded-full px-3 py-1.5 ${show === x.v ? "bg-paper-2 font-medium text-ink" : "text-ink-2 hover:bg-paper-2"}`}
              >
                {x.label}
              </Link>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="card text-sm text-ink-2">
          {tab === "drafts" ? "No drafts. When you start a Quick apply and don't send it, it waits here." : "Nothing here yet."}
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <Monogram name={a.company} />
              <div className="min-w-0 flex-1">
                <Link href={tab === "drafts" ? `/apply/${a.jobId}` : `/applied/${a.jobId}`} className="font-medium hover:underline">
                  {a.title}
                </Link>
                <p className="truncate text-sm text-muted">
                  {a.company}
                  {placeLine(a.location, a.workplace) ? ` · ${placeLine(a.location, a.workplace)}` : ""}
                  {a.pay ? ` · ${a.pay.label}` : ""}
                </p>
                {a.lastEmail ? (
                  <p className={`mt-1 text-sm ${a.unseen ? "font-medium text-tang-dark" : "text-ink-2"}`}>
                    ✉ {shortDay(a.lastEmail.receivedAt)}: {a.lastEmail.summary || a.lastEmail.subject}
                  </p>
                ) : tab === "sent" ? (
                  <p className="mt-1 text-xs text-muted">
                    Sent {shortDay(a.sentAt)}
                    {a.stale ? " · no reply in 3 weeks, maybe follow up" : ""}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted">Started {shortDay(a.createdAt)}</p>
                )}
              </div>
              {tab === "drafts" ? (
                <div className="flex items-center gap-2">
                  <Link href={`/apply/${a.jobId}`} className="btn">
                    Finish
                  </Link>
                  <form action={deleteDraft}>
                    <input type="hidden" name="jobId" value={a.jobId} />
                    <button className="btn-ghost text-muted">Delete</button>
                  </form>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  {a.unseen > 0 && <span className="chip bg-tang text-white">{a.unseen} new</span>}
                  <StatusPill status={a.status} />
                  <Link href={`/applied/${a.jobId}`} className="link text-sm" aria-label={`Details for ${a.title}`}>
                    Details
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        Statuses: {Object.entries(STATUS_WORD).filter(([k]) => k !== "drafted" && k !== "received").map(([, v]) => v).join(" · ")}. Emails from companies move these along on their own.
      </p>
    </div>
  );
}
