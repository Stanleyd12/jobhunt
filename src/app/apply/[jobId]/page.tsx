import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { getProfile } from "@/lib/profile";
import { getDraft, missingRequired, pacingBlock } from "@/lib/apply";
import type { DraftAnswer } from "@/lib/apply/draft";
import { confirmSent, discardDraft, quickApply } from "../actions";
import { PreviewForm } from "./PreviewForm";
import { ActionForm } from "@/components/ActionForm";
import { StatusPill } from "@/components/ScoreBadge";

export const dynamic = "force-dynamic";

const SOURCE_NOTE: Record<DraftAnswer["source"], { text: string; tone: string }> = {
  profile: { text: "From your profile", tone: "text-stone-500" },
  written: { text: "Written for this job", tone: "text-sky-700" },
  default: { text: "Default", tone: "text-stone-500" },
  ask_user: { text: "Needs your answer", tone: "text-amber-700 font-semibold" },
  resume: { text: "Attached", tone: "text-stone-500" },
  user: { text: "Your answer", tone: "text-emerald-700" },
};

function FieldInput({ a, i }: { a: DraftAnswer; i: number }) {
  const f = a.field;
  const name = `a${i}`;
  if (f.type === "file") {
    return <p className="text-sm text-stone-700">{a.source === "resume" ? "Your resume will be attached." : "Not attached. Add it yourself in the browser window if you want to."}</p>;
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

export default async function ApplyPage({ params }: PageProps<"/apply/[jobId]">) {
  const { jobId: raw } = await params;
  const jobId = Number(raw);
  const profile = getProfile();
  if (!profile) notFound();
  const job = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as
    | { id: number; title: string; company: string; location: string | null; apply_url: string }
    | undefined;
  if (!job) notFound();
  const app = getDraft(profile.id, jobId);

  if (!app?.draft) {
    return (
      <div className="card mx-auto max-w-xl">
        <h1 className="text-xl font-semibold">{job.title}</h1>
        <p className="text-stone-600">{job.company}</p>
        <ActionForm action={quickApply} submitLabel="Prepare application" pendingLabel="Reading the form and drafting answers…" className="mt-4">
          <input type="hidden" name="jobId" value={jobId} />
        </ActionForm>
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
        : missing.length
          ? `Answer the required fields marked below (${missing.length}).`
          : pacing;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-stone-500">
            <Link href="/jobs" className="hover:underline">
              ← Jobs
            </Link>
          </p>
          <h1 className="mt-1 text-2xl font-semibold">{job.title}</h1>
          <p className="text-stone-600">
            {job.company}
            {job.location ? ` · ${job.location}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusPill status={app.status} />
          <a href={d.formUrl} target="_blank" rel="noreferrer" className="btn-ghost">
            Open the real form ↗
          </a>
        </div>
      </div>

      <div className="card space-y-1 text-sm">
        <p>
          This is exactly what will be sent to <strong>{job.company}</strong> through their own application form. Edit anything, then press Send.
        </p>
        {needAnswers > 0 && <p className="text-amber-800">{needAnswers} question(s) need your answer.</p>}
        {d.hasCaptcha && <p className="text-stone-600">This form has a CAPTCHA. If it asks you to solve one, the browser window will wait for you.</p>}
        {d.lastMessage && <p className="text-red-700">{d.lastMessage}</p>}
      </div>

      {d.needsAccount ? (
        <div className="card text-sm">
          This employer&apos;s site makes you create an account before applying, so the app won&apos;t fill it for you.{" "}
          <a href={d.formUrl} target="_blank" rel="noreferrer" className="underline">
            Apply there
          </a>{" "}
          and then mark it sent.
        </div>
      ) : (
        <PreviewForm jobId={jobId} sendDisabledReason={sendDisabledReason}>
          {d.answers.map((a, i) => {
            const note = SOURCE_NOTE[a.source];
            return (
              <div key={i} className={`card ${a.source === "ask_user" ? "border-amber-300" : ""}`}>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <label className="text-sm font-medium">
                    {a.field.label || "(unlabelled field)"}
                    {a.field.required && <span className="text-red-600"> *</span>}
                  </label>
                  <span className={`text-xs ${note.tone}`}>
                    {note.text}
                    {a.note ? ` · ${a.note}` : ""}
                  </span>
                </div>
                {a.field.description && <p className="mb-2 text-xs text-stone-500">{a.field.description}</p>}
                <FieldInput a={a} i={i} />
              </div>
            );
          })}
        </PreviewForm>
      )}

      <div className="flex flex-wrap gap-3 border-t border-stone-200 pt-4">
        {app.status === "drafted" && (d.awaitingConfirmation || d.needsAccount) && (
          <form action={confirmSent}>
            <input type="hidden" name="jobId" value={jobId} />
            <button className="btn">I finished it, mark as sent</button>
          </form>
        )}
        {app.status === "drafted" && (
          <>
            <ActionForm action={quickApply} submitLabel="Redraft from scratch" pendingLabel="Redrafting…" submitClassName="btn-ghost" className="-mt-3">
              <input type="hidden" name="jobId" value={jobId} />
              <input type="hidden" name="redo" value="1" />
            </ActionForm>
            <form action={discardDraft}>
              <input type="hidden" name="jobId" value={jobId} />
              <button className="btn-ghost text-stone-500">Discard draft</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
