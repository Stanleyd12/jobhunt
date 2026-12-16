import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listApplied, STATUS_WORD, type AppliedRow } from "@/lib/applied";
import { placeLine, shortDay } from "@/lib/jobfacts";
import { Monogram, StatusPill } from "@/components/ScoreBadge";
import { deleteDraft, startPastImport } from "../actions";
import { emailAccount } from "@/lib/email";
import { importState, IMPORT_RANGES } from "@/lib/pastapps";
import { AutoRefresh } from "@/components/RunStatus";
import { DraftButton, draftLine } from "@/components/DraftStatus";
import { kickDraftQueue } from "@/lib/apply/queue";

export const dynamic = "force-dynamic";

const FILTERS = [
  { v: "", label: "All" },
  { v: "waiting", label: "Waiting", match: (a: AppliedRow) => a.status === "sent" || a.status === "viewed" },
  { v: "interview", label: "Interviews", match: (a: AppliedRow) => a.status === "interview" || a.status === "offer" },
  { v: "closed", label: "Closed", match: (a: AppliedRow) => ["rejected", "withdrawn", "ghosted"].includes(a.status) },
  { v: "email", label: "Found in email" },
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
  const rows = tab === "drafts" ? drafts : show === "email" ? sent.filter((a) => a.fromEmail) : f?.match ? sent.filter(f.match) : sent;
  kickDraftQueue();
  const writingDrafts = drafts.some((d) => d.draftState === "queued" || d.draftState === "drafting");
  const imp = importState();
  const running = imp?.status === "running";
  const PHASE = { searching: "Searching your email", reading: "Reading emails", sorting: "Picking out applications", saving: "Saving", done: "Done" };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">{profile.data.track}</p>
        <h1 className="mt-1 text-4xl font-semibold">Your applications</h1>
        <p className="mt-1 text-sm text-muted">Everything you sent, where it stands, and any emails about it.</p>
      </div>

      {/* Bring in applications sent before the app, from email. */}
      <section className="card">
        <AutoRefresh active={running || (tab === "drafts" && writingDrafts)} />
        <h2 className="text-lg font-semibold">Find past applications in your email</h2>
        {!emailAccount() ? (
          <p className="mt-1 text-sm text-ink-2">
            Connect your email first on{" "}
            <Link href="/sources#email" className="link">
              Where we look
            </Link>
            .
          </p>
        ) : running ? (
          <div className="mt-2 text-sm">
            <p className="font-medium">
              {PHASE[imp.phase]}
              {imp.total ? ` (${imp.done} of ${imp.total})` : "…"}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper-2">
              <div className="h-full bg-teal transition-all" style={{ width: `${imp.total ? Math.round((imp.done / imp.total) * 100) : 5}%` }} />
            </div>
            <p className="mt-2 text-muted">{imp.relevant} emails about applications so far. You can leave this page; it keeps going.</p>
          </div>
        ) : (
          <>
            <p className="mt-1 text-sm text-ink-2">
              Reads confirmations, interview invites and rejections in your email and adds each job you applied to here, with where it stands.
              Read-only: nothing in your email changes.
            </p>
            <form action={startPastImport} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <select name="days" defaultValue="365" aria-label="How far back" className="pill-select">
                {IMPORT_RANGES.map((r) => (
                  <option key={r.days} value={r.days}>
                    {r.label}
                  </option>
                ))}
              </select>
              <button className="btn">Find them</button>
            </form>
            {imp?.status === "done" && (
              <p className="mt-2 text-sm text-teal">
                Last scan ({IMPORT_RANGES.find((r) => r.days === imp.days)?.label.toLowerCase() ?? `${imp.days} days`}): read {imp.total} emails, added{" "}
                {imp.added} application{imp.added === 1 ? "" : "s"}, updated {imp.updated}.{" "}
                {imp.added > 0 && (
                  <Link href="/applied?show=email" className="link">
                    See them
                  </Link>
                )}
              </p>
            )}
            {imp?.status === "failed" && <p className="mt-2 text-sm text-tang-dark">The last scan stopped: {imp.error}</p>}
          </>
        )}
      </section>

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
          {tab === "drafts" ? "No drafts. Press Start draft on any job and it's written in the background and waits here." : "Nothing here yet."}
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
                  {a.fromEmail && <span className="mr-1.5 rounded bg-paper-2 px-1.5 py-0.5 text-xs">from email</span>}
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
                  <p className={`mt-1 text-sm ${draftLine(a).tone}`}>
                    {draftLine(a).text} · started {shortDay(a.createdAt)}
                  </p>
                )}
              </div>
              {tab === "drafts" ? (
                <div className="flex items-center gap-2">
                  <DraftButton a={a} />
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
