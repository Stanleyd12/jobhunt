import Link from "next/link";
import { redirect } from "next/navigation";
import { getProfile, listProfiles } from "@/lib/profile";
import { hasApiKey } from "@/lib/claude";
import { editSavedAnswer, makeResume, removeTrack, updateProfile, uploadResume } from "../actions";
import { listSavedAnswers } from "@/lib/apply/memory";
import { ActionForm } from "@/components/ActionForm";

export const dynamic = "force-dynamic";

function Field({ name, label, value, area, hint }: { name: string; label: string; value: string; area?: boolean; hint?: string }) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      {area ? (
        <textarea id={name} name={name} defaultValue={value} rows={3} className="input" />
      ) : (
        <input id={name} name={name} defaultValue={value} className="input" />
      )}
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export default function ProfilePage() {
  const profile = getProfile();
  if (!profile) redirect("/");
  const p = profile.data;
  const list = (v: string[] | undefined) => (v ?? []).join("\n");
  const tracks = listProfiles();
  const saved = listSavedAnswers();

  return (
    <div className="space-y-10">
      <div>
        <p className="eyebrow">Profile</p>
        <h1 className="mt-1 text-4xl font-semibold">{p.track}</h1>
        <p className="mt-2 text-ink-2">Everything here is used to find and score jobs, and to fill in applications.</p>
      </div>

      {!hasApiKey() && (
        <div className="rounded-2xl bg-amber-soft p-4 text-sm text-amber-ink">
          No Claude API key found. Copy <code>.env.example</code> to <code>.env</code>, add your key, and restart the app.
        </div>
      )}

      <section className="card space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold">Resume</h2>
          {profile.resumeFilename && (
            <a href="/resume" target="_blank" className="link">
              Open {profile.resumeFilename}
            </a>
          )}
        </div>
        <p className="text-sm text-ink-2">
          {profile.resumeFilename ? "This is the file attached when you apply." : "No resume yet. Upload one, or have me write one from your profile."}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <ActionForm action={uploadResume} submitLabel="Upload and rescan" pendingLabel="Reading it…" submitClassName="btn-ghost" className="rounded-xl border border-line p-4">
            <span className="text-sm font-medium">Use a different resume</span>
            <input type="file" name="resume" accept=".pdf,.docx,.txt" className="mt-2 block text-sm file:mr-3 file:rounded-full file:border-0 file:bg-paper-2 file:px-4 file:py-2 file:text-sm" required />
          </ActionForm>
          <ActionForm action={makeResume} submitLabel="Write my resume" pendingLabel="Writing it…" submitClassName="btn-ghost" className="rounded-xl border border-line p-4">
            <span className="text-sm font-medium">Make one from this profile</span>
            <p className="mt-1 text-xs text-muted">A clean PDF from the details below. Edit the profile first if anything is off.</p>
          </ActionForm>
        </div>
      </section>

      <ActionForm action={updateProfile} submitLabel="Save profile" submitClassName="btn-accent" className="space-y-10">
        <section className="card space-y-4">
          <h2 className="text-xl font-semibold">What you&apos;re looking for</h2>
          <p className="text-sm text-muted">One per line.</p>
          <Field name="track" label="Name of this track" value={p.track} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="roles" label="Roles" value={list(p.targets.roles)} area />
            <Field name="locations" label="Places" value={list(p.targets.locations)} area hint="Jobs elsewhere score low unless fully remote." />
            <Field name="industries_preferred" label="Industries you want" value={list(p.targets.industries_preferred)} area />
            <Field name="industries_avoid" label="Industries to avoid" value={list(p.targets.industries_avoid)} area />
            <Field name="interests" label="Your interests" value={list(p.targets.interests)} area />
            <Field name="deal_breakers" label="Deal breakers" value={list(p.targets.deal_breakers)} area />
            <Field name="must_haves" label="Must-haves" value={list(p.targets.must_haves)} area />
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="remote">
                  Remote
                </label>
                <select id="remote" name="remote" defaultValue={p.targets.remote} className="input">
                  <option value="remote_only">Remote only</option>
                  <option value="remote_or_hybrid">Remote or hybrid</option>
                  <option value="any">Any</option>
                  <option value="onsite_only">On-site only</option>
                </select>
              </div>
              <Field name="min_salary" label="Lowest salary (yearly)" value={String(p.targets.min_salary || "")} />
            </div>
            <Field name="seniority" label="Level" value={p.targets.seniority} />
            <Field name="work_authorization" label="Work authorization" value={p.targets.work_authorization} />
          </div>
        </section>

        <section className="card space-y-4">
          <h2 className="text-xl font-semibold">About you</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="name" label="Name" value={p.name} />
            <Field name="email" label="Email" value={p.email} />
            <Field name="phone" label="Phone" value={p.phone} />
            <Field name="location" label="Where you live" value={p.location} />
          </div>
          <Field name="headline" label="Headline" value={p.headline} />
          <Field name="summary" label="Summary" value={p.summary} area />
          <Field name="skills" label="Skills" value={p.skills.join(", ")} area hint="Comma separated." />
        </section>

        {p.experience.length > 0 && (
          <section className="card">
            <h2 className="text-xl font-semibold">Experience</h2>
            <ul className="mt-3 space-y-3 text-sm">
              {p.experience.map((e, i) => (
                <li key={i}>
                  <div className="font-medium">
                    {e.title}
                    {e.company ? `, ${e.company}` : ""}
                  </div>
                  <div className="text-muted">
                    {[e.start, e.end].filter(Boolean).join(" – ")}
                    {e.location ? ` · ${e.location}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </ActionForm>

      <section className="card space-y-4" id="saved-answers">
        <div>
          <h2 className="text-xl font-semibold">Saved answers</h2>
          <p className="mt-1 text-sm text-muted">
            Whatever you type on an application is remembered here and filled in for you the next time a form asks the same thing.
          </p>
        </div>
        {saved.length === 0 ? (
          <p className="text-sm text-ink-2">Nothing saved yet. Answer a question on any application and it shows up here.</p>
        ) : (
          <ul className="divide-y divide-line">
            {saved.map((a) => (
              <li key={a.key} className="py-3">
                <form action={editSavedAnswer} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
                  <input type="hidden" name="key" value={a.key} />
                  <span className="text-sm font-medium">{a.label}</span>
                  <input name="value" defaultValue={a.values.length ? a.values.join(", ") : a.value} className="input py-1.5" />
                  <span className="flex gap-3">
                    <button className="link">Save</button>
                    <button name="delete" value="1" className="link text-muted">
                      Forget
                    </button>
                  </span>
                </form>
                {a.uses > 0 && <p className="mt-1 text-xs text-muted">Used on {a.uses} application{a.uses === 1 ? "" : "s"}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-wrap items-center gap-4 border-t border-line pt-6 text-sm">
        <Link href="/start" className="link">
          + Add another career track
        </Link>
        {tracks.length > 1 && (
          <details className="ml-auto">
            <summary className="cursor-pointer text-muted">Delete this track</summary>
            <form action={removeTrack} className="mt-2 flex items-center gap-2">
              <input type="hidden" name="id" value={profile.id} />
              <input type="hidden" name="confirm" value="yes" />
              <span className="text-muted">Removes its jobs, matches and applications.</span>
              <button className="btn-ghost text-tang-dark">Delete {p.track}</button>
            </form>
          </details>
        )}
      </section>
    </div>
  );
}
