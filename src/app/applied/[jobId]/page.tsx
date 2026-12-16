import Link from "next/link";
import { notFound } from "next/navigation";
import { getProfile } from "@/lib/profile";
import { appliedDetail, markEmailsSeen, STATUS_WORD } from "@/lib/applied";
import { ageLabel, ageDays, placeLine, shortDay } from "@/lib/jobfacts";
import { STATUSES } from "@/lib/store";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { saveAppNotes, setStatus } from "../../actions";

export const dynamic = "force-dynamic";

const NEXT_STEP: Record<string, string> = {
  sent: "Nothing to do yet. Companies usually reply within 1 to 3 weeks; any email about it shows up here.",
  viewed: "They've looked at it. Keep an eye on your email.",
  interview: "You have an interview step. Open the email below to reply or pick a time.",
  offer: "You have an offer. Open the email below for the details.",
  rejected: "They went with someone else. Nothing more to do here.",
  ghosted: "No reply in a while. A short, polite follow-up to the recruiter is fine, or let it go.",
  withdrawn: "You withdrew from this one.",
};

export default async function AppliedDetailPage({ params }: PageProps<"/applied/[jobId]">) {
  const profile = getProfile();
  if (!profile) notFound();
  const jobId = Number((await params).jobId);
  const a = appliedDetail(profile.id, jobId);
  if (!a) notFound();
  // Opening the page counts as reading the email updates (they stay highlighted on this visit).
  if (a.unseen) markEmailsSeen(a.id);
  const age = ageDays(a.postedAt, null);
  const stale = a.stale ? "ghosted" : a.status;

  // One timeline: status changes and emails together, newest first.
  const timeline = [
    ...a.events.map((e) => ({ at: e.at, kind: "event" as const, status: e.status, text: e.note ?? `Marked ${STATUS_WORD[e.status]?.toLowerCase() ?? e.status}` })),
  ].sort((x, y) => y.at.localeCompare(x.at));

  return (
    <div className="space-y-8">
      <Link href="/applied" className="link text-sm">
        ← All applications
      </Link>

      <header className="flex flex-wrap items-start gap-4">
        <Monogram name={a.company} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl leading-tight font-semibold">{a.title}</h1>
          <p className="mt-1 text-ink-2">
            {a.company}
            {placeLine(a.location, a.workplace) ? ` · ${placeLine(a.location, a.workplace)}` : ""}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <StatusPill status={a.status} />
            <FitMeter score={a.score} dealbreakers={0} postedAt={null} />
            {a.sentAt && <span className="text-sm text-muted">Sent {shortDay(a.sentAt)}</span>}
          </div>
        </div>
        <div className="text-right">
          {a.pay ? <p className="serif text-3xl leading-none font-semibold">{a.pay.label}</p> : <p className="text-sm text-muted">Pay not listed</p>}
        </div>
      </header>

      <section className="rounded-2xl bg-paper-2 p-5">
        <p className="font-medium">{NEXT_STEP[stale] ?? ""}</p>
        <form action={setStatus} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="jobId" value={a.jobId} />
          <span className="text-ink-2">Something changed?</span>
          <select name="status" defaultValue={a.status} aria-label="Status" className="pill-select">
            {STATUSES.filter((s) => s !== "drafted").map((s) => (
              <option key={s} value={s}>
                {STATUS_WORD[s]}
              </option>
            ))}
          </select>
          <button className="btn-ghost">Update</button>
        </form>
      </section>

      <section>
        <h2 className="text-xl font-semibold">Emails about this job</h2>
        {a.emails.length === 0 ? (
          <p className="mt-2 text-sm text-ink-2">
            None yet. When the company writes (got your application, interview, decision), it shows up here and the status updates on its own.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {a.emails.map((e) => (
              <li key={e.id} className={`card ${e.seen ? "" : "border-2 border-tang"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill status={e.status} />
                  {!e.seen && <span className="chip bg-tang text-white">New</span>}
                  <span className="text-sm text-muted">{shortDay(e.receivedAt)}</span>
                </div>
                <p className="mt-2 font-medium">{e.summary || e.subject}</p>
                <p className="mt-1 text-sm text-ink-2">
                  “{e.subject}” from {e.fromName || e.fromAddr}
                </p>
                <p className="mt-2 text-sm">
                  {e.link ? (
                    <a href={e.link} target="_blank" rel="noreferrer" className="link">
                      Open in Gmail ↗
                    </a>
                  ) : (
                    <span className="text-muted">Search your email for the subject above to open it.</span>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-xl font-semibold">History</h2>
        <ol className="mt-3 space-y-2 border-l-2 border-line pl-4 text-sm">
          {timeline.map((t, i) => (
            <li key={i}>
              <span className="text-muted">{shortDay(t.at)}</span> · <span className="font-medium">{STATUS_WORD[t.status] ?? t.status}</span>
              {t.text ? <span className="text-ink-2"> · {t.text}</span> : null}
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="text-xl font-semibold">Your notes</h2>
        <form action={saveAppNotes} className="mt-2 space-y-2">
          <input type="hidden" name="jobId" value={a.jobId} />
          <textarea name="notes" defaultValue={a.notes} rows={3} className="input" placeholder="Recruiter's name, interview date, what to prepare…" />
          <button className="btn-ghost">Save notes</button>
        </form>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="text-xl font-semibold">The job</h2>
          <ul className="mt-2 space-y-1 text-sm text-ink-2">
            {age != null && <li>Posted {ageLabel(age)}</li>}
            {a.foundVia && <li>Found on {a.foundVia}</li>}
            {a.summary && <li>{a.summary}</li>}
            {a.reasons.slice(0, 3).map((r) => (
              <li key={r} className="text-teal">
                ✓ {r}
              </li>
            ))}
            {a.gaps.slice(0, 2).map((g) => (
              <li key={g} className="text-amber-ink">
                – {g}
              </li>
            ))}
          </ul>
          {a.fromEmail ? (
            <p className="mt-3 text-sm text-muted">Found in your email: you applied before using the app.</p>
          ) : null}
          {!a.applyUrl.startsWith("email-import:") && (
            <a href={a.applyUrl} target="_blank" rel="noreferrer" className="link mt-3 inline-block text-sm">
              {a.fromEmail ? "Open the first email ↗" : "See the posting ↗"}
            </a>
          )}
          {a.description && (
            <details className="mt-3 text-sm">
              <summary className="link cursor-pointer">Read the full description</summary>
              <p className="mt-2 max-h-96 overflow-auto rounded-xl bg-paper-2 p-4 whitespace-pre-line text-ink-2">{a.description}</p>
            </details>
          )}
        </div>
        <div>
          <h2 className="text-xl font-semibold">What you sent</h2>
          {a.sent.length === 0 ? (
            <p className="mt-2 text-sm text-ink-2">You applied outside the app, so there&apos;s no copy of the form here.</p>
          ) : (
            <dl className="mt-2 space-y-2 text-sm">
              {a.sent
                .filter((s) => s.value)
                .map((s, i) => (
                  <div key={i}>
                    <dt className="text-muted">{s.label}</dt>
                    <dd className="whitespace-pre-line text-ink">{s.value}</dd>
                  </div>
                ))}
            </dl>
          )}
        </div>
      </section>
    </div>
  );
}
