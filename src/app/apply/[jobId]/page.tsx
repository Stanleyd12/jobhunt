import { canQuickApply } from "@/lib/ats/types";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { getProfile } from "@/lib/profile";
import { getDraft, missingRequired, pacingBlock, tidySendSessions } from "@/lib/apply";
import { getSession } from "@/lib/apply/session";
import { parsePay } from "@/lib/jobfacts";
import { SendWindow } from "@/components/SendWindow";
import type { DraftAnswer } from "@/lib/apply/draft";
import { appliedElsewhere, confirmSent, discardDraft, quickApply, skipJob } from "../actions";
import { PreviewForm } from "./PreviewForm";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/RunStatus";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { parseJson } from "@/lib/db";

export const dynamic = "force-dynamic";

const SOURCE_NOTE: Record<DraftAnswer["source"], { text: string; tone: string }> = {
  profile: { text: "From your profile", tone: "text-muted" },
  saved: { text: "Your saved answer", tone: "text-teal" },
  written: { text: "Written for this job", tone: "text-teal" },
  default: { text: "Default", tone: "text-muted" },
  ask_user: { text: "Needs your answer", tone: "text-tang-dark font-semibold" },
  resume: { text: "Attached", tone: "text-muted" },
  user: { text: "Your answer · saved for next time", tone: "text-teal" },
};

function FieldInput({ a, i }: { a: DraftAnswer; i: number }) {
  const f = a.field;
  const name = `a${i}`;
  if (f.type === "file") {
    return <p className="text-sm text-ink-2">{a.source === "resume" ? "Your resume will be attached." : "Not attached. Add it yourself in the browser window if you want to."}</p>;
  }
  if ((f.type === "select" || f.type === "radio" || f.type === "combobox") && f.options?.length) {
    return (
      <select name={name} defaultValue={a.value} className="input">
        <option value="">Leave blank</option>
        {f.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (f.type === "checkbox" && f.group && f.options?.length) {
    return (
      <div className="space-y-1">
        <input type="hidden" name={`g${i}`} value="1" />
        {f.options.map((o) => (
          <label key={o} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`${name}[]`} value={o} defaultChecked={a.values.includes(o)} />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (f.type === "checkbox") {
    return (
      <select name={name} defaultValue={a.value ? "yes" : ""} className="input w-auto">
        <option value="">Unticked</option>
        <option value="yes">Ticked</option>
      </select>
    );
  }
  if (f.type === "textarea" || a.value.length > 120) {
    return <textarea name={name} defaultValue={a.value} rows={Math.min(14, Math.max(4, Math.ceil(a.value.length / 90)))} className="input" />;
  }
  return <input name={name} defaultValue={a.value} className="input" />;
}

export default async function ApplyPage({ params, searchParams }: PageProps<"/apply/[jobId]">) {
  const { jobId: raw } = await params;
  const sp = await searchParams;
  const jobId = Number(raw);
  const profile = getProfile();
  if (!profile) notFound();
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as
    | { id: number; title: string; company: string; location: string | null; apply_url: string; ats: string; salary: string | null; posted_at: string | null }
    | undefined;
  if (!job) notFound();
  const m = db.prepare("SELECT * FROM matches WHERE job_id = ? AND profile_id = ?").get(jobId, profile.id) as Record<string, unknown> | undefined;
  const reasons = parseJson<string[]>(m?.reasons, []);
  const gaps = parseJson<string[]>(m?.gaps, []);
  const dealbreakers = parseJson<string[]>(m?.dealbreakers, []);
  const app = getDraft(profile.id, jobId);
  tidySendSessions();
  const session = getSession(profile.id, jobId);
  const quick = canQuickApply(job.ats);

  const header = (
    <div className="space-y-5">
      {sp.sent && (
        <div className="rounded-2xl bg-teal-soft px-4 py-3 text-sm font-medium text-teal">Sent. Here&apos;s the next one.</div>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <Monogram name={job.company} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl leading-tight font-semibold">{job.title}</h1>
          <p className="mt-1 text-ink-2">
            {job.company}
            {job.location ? ` · ${job.location}` : ""}
            {parsePay(job.salary) ? ` · ${parsePay(job.salary)!.label}` : ""}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {app && <StatusPill status={app.status} />}
          <FitMeter score={m ? Number(m.score) : null} dealbreakers={dealbreakers.length} postedAt={job.posted_at} />
        </div>
      </div>
      {m?.summary ? <p className="max-w-3xl text-ink-2">{String(m.summary)}</p> : null}
      {(reasons.length > 0 || gaps.length > 0 || dealbreakers.length > 0) && (
        <div className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <ul className="space-y-1">
            {reasons.slice(0, 4).map((r) => (
              <li key={r} className="text-teal">
                ✓ {r}
              </li>
            ))}
          </ul>
          <ul className="space-y-1">
            {[...dealbreakers.map((d) => `Deal breaker: ${d}`), ...gaps].slice(0, 4).map((g) => (
              <li key={g} className="text-amber-ink">
                – {g}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  if (!app?.draft) {
    // A draft started from the Jobs page that's still being written, failed, or saved for later (sites we can't fill).
    const pending = app?.status === "drafted" ? (db.prepare("SELECT draft_state, draft_error FROM applications WHERE profile_id = ? AND job_id = ?").get(profile.id, jobId) as { draft_state: string | null; draft_error: string | null }) : null;
    const fresh = !app || !!pending;
    const writing = pending?.draft_state === "queued" || pending?.draft_state === "drafting";
    return (
      <div className="mx-auto max-w-3xl space-y-8">
        {header}
        <div className="card flex flex-wrap items-center gap-3">
          {writing ? (
            <p className="text-sm font-medium text-ink">
              <AutoRefresh active />
              Writing this draft in the background. It&apos;s ready in about a minute; this page updates on its own.
            </p>
          ) : quick && fresh ? (
            <ActionForm action={quickApply} submitLabel="Draft my application" pendingLabel="Reading their form and drafting… (about a minute)" submitClassName="btn-accent" className="-mt-3">
              <input type="hidden" name="jobId" value={jobId} />
            </ActionForm>
          ) : fresh ? (
            <>
              <a href={job.apply_url} target="_blank" rel="noreferrer" className="btn-accent">
                Open and apply on their site ↗
              </a>
              <form action={appliedElsewhere}>
                <input type="hidden" name="jobId" value={jobId} />
                <button className="btn-ghost">I applied</button>
              </form>
            </>
          ) : (
            <p className="text-sm text-ink-2">You marked this one as {app.status}.</p>
          )}
          {!app && (
            <form action={skipJob}>
              <input type="hidden" name="jobId" value={jobId} />
              <button className="btn-ghost">Skip, not for me</button>
            </form>
          )}
          <a href={job.apply_url} target="_blank" rel="noreferrer" className="link ml-auto">
            See the posting
          </a>
        </div>
        {pending?.draft_state === "failed" && <p className="text-sm text-tang-dark">The background draft didn&apos;t work: {pending.draft_error}. Try again above.</p>}
        {!quick && fresh && (
          <p className="text-sm text-muted">This company&apos;s form isn&apos;t one I can fill yet, so open it and press Apply there.</p>
        )}
      </div>
    );
  }

  const d = app.draft;
  const needAnswers = d.answers.filter((a) => a.source === "ask_user").length;
  const missing = missingRequired(d);
  const pacing = pacingBlock(profile.id, job.company);
  const sendDisabledReason =
    app.status !== "drafted"
      ? `This application is already ${app.status}.`
      : d.needsAccount
        ? "This site needs an account, so apply there yourself."
        : pacing;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {header}

      {session && <SendWindow s={session} jobId={jobId} />}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-paper-2 px-4 py-3 text-sm text-ink-2">
        <span>This is exactly what goes to {job.company}. Change anything, then Send.</span>
        {needAnswers > 0 && <span className="font-semibold text-tang-dark">{needAnswers} need your answer</span>}
        {d.hasCaptcha && <span>If a CAPTCHA appears, the window waits for you.</span>}
        <a href={d.formUrl} target="_blank" rel="noreferrer" className="link ml-auto">
          Their form ↗
        </a>
      </div>
      {d.lastMessage && !session && <p className="text-sm text-tang-dark">{d.lastMessage}</p>}

      {d.needsAccount ? (
        <div className="card text-sm">
          This site makes you create an account first, so I won&apos;t fill it.{" "}
          <a href={d.formUrl} target="_blank" rel="noreferrer" className="link">
            Apply there
          </a>{" "}
          and then mark it sent below.
        </div>
      ) : (
        <PreviewForm jobId={jobId} sendDisabledReason={sendDisabledReason} missingCount={missing.length}>
          {d.answers.map((a, i) => {
            const note = SOURCE_NOTE[a.source];
            return (
              <div
                key={i}
                className={`card ${
                  a.field.required && missing.includes(a.field.label)
                    ? "border-tang bg-tang-soft/40"
                    : a.source === "ask_user"
                      ? "border-tang/60 bg-tang-soft/30"
                      : ""
                }`}
              >
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <label className="text-sm font-medium">
                    {a.field.label || "(unlabelled field)"}
                    {a.field.required && <span className="text-tang"> *</span>}
                  </label>
                  <span className={`text-xs ${note.tone}`}>
                    {note.text}
                    {a.note ? ` · ${a.note}` : ""}
                  </span>
                </div>
                {a.field.description && <p className="mb-2 text-xs text-muted">{a.field.description}</p>}
                <FieldInput a={a} i={i} />
              </div>
            );
          })}
        </PreviewForm>
      )}

      <div className="flex flex-wrap gap-3 border-t border-line pt-4">
        {app.status === "drafted" && (d.awaitingConfirmation || d.needsAccount) && (
          <form action={confirmSent}>
            <input type="hidden" name="jobId" value={jobId} />
            <button className="btn">I finished it, mark as sent</button>
          </form>
        )}
        {app.status === "drafted" && (
          <>
            <ActionForm action={quickApply} submitLabel="Redraft" pendingLabel="Redrafting…" submitClassName="btn-ghost" className="-mt-3">
              <input type="hidden" name="jobId" value={jobId} />
              <input type="hidden" name="redo" value="1" />
            </ActionForm>
            <form action={discardDraft}>
              <input type="hidden" name="jobId" value={jobId} />
              <button className="btn-ghost">Discard draft</button>
            </form>
            <form action={skipJob}>
              <input type="hidden" name="jobId" value={jobId} />
              <button className="btn-ghost">Skip, not for me</button>
            </form>
          </>
        )}
        <Link href="/" className="link ml-auto self-center">
          Back home
        </Link>
      </div>
    </div>
  );
}
