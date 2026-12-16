import { getProfile } from "@/lib/profile";
import { hasApiKey } from "@/lib/claude";
import { updateProfile, uploadResume } from "../actions";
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
      {hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}
    </div>
  );
}

export default function ProfilePage() {
  const profile = getProfile();
  const p = profile?.data;
  const list = (v: string[] | undefined) => (v ?? []).join("\n");

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Your profile</h1>

      {!hasApiKey() && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          No Claude API key found. Copy <code>.env.example</code> to <code>.env</code>, add your key, and restart the app.
        </div>
      )}

      <section className="card">
        <h2 className="text-lg font-semibold">Resume</h2>
        <p className="mt-1 text-sm text-stone-600">
          {profile?.resumeFilename ? `Current: ${profile.resumeFilename}. ` : ""}Upload your resume and say what you want. The app builds
          your profile, picks the searches, and starts finding jobs by itself.
        </p>
        <ActionForm
          action={uploadResume}
          submitLabel={profile ? "Update and find jobs" : "Find jobs for me"}
          pendingLabel="Reading your resume…"
          className="mt-3 space-y-3"
        >
          <input type="file" name="resume" accept=".pdf,.docx,.txt" className="text-sm" required />
          <div>
            <label className="label" htmlFor="preferences">
              What are you looking for? (optional)
            </label>
            <textarea
              id="preferences"
              name="preferences"
              rows={4}
              className="input"
              placeholder="In your own words: the kind of work, industries you want or want to leave, salary, remote or hybrid, cities. For example: tech roles in music or entertainment, not finance, $120K+, hybrid or remote, Tampa, Miami or New York."
            />
          </div>
        </ActionForm>
      </section>

      {p && (
        <ActionForm action={updateProfile} submitLabel="Save profile" className="space-y-8">
          <section className="card space-y-4">
            <h2 className="text-lg font-semibold">What you&apos;re looking for</h2>
            <p className="text-sm text-stone-600">One item per line. Jobs are scored against these.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="roles" label="Target roles" value={list(p.targets.roles)} area />
              <Field name="locations" label="Locations" value={list(p.targets.locations)} area hint="Cities or metro areas. Jobs elsewhere score low unless fully remote." />
              <Field name="industries_preferred" label="Industries to favour" value={list(p.targets.industries_preferred)} area />
              <Field name="industries_avoid" label="Industries to avoid" value={list(p.targets.industries_avoid)} area />
              <Field name="interests" label="Your interests" value={list(p.targets.interests)} area hint="Used to spot companies you'd care about." />
              <Field name="must_haves" label="Must-haves" value={list(p.targets.must_haves)} area />
              <Field name="deal_breakers" label="Deal breakers" value={list(p.targets.deal_breakers)} area />
              <div className="space-y-4">
                <div>
                  <label className="label" htmlFor="remote">Remote</label>
                  <select id="remote" name="remote" defaultValue={p.targets.remote} className="input">
                    <option value="remote_only">Remote only</option>
                    <option value="remote_or_hybrid">Remote or hybrid</option>
                    <option value="any">Any</option>
                    <option value="onsite_only">On-site only</option>
                  </select>
                </div>
                <Field name="min_salary" label="Minimum salary (yearly)" value={String(p.targets.min_salary || "")} />
                <Field name="seniority" label="Seniority" value={p.targets.seniority} />
                <Field name="work_authorization" label="Work authorization" value={p.targets.work_authorization} />
              </div>
            </div>
          </section>

          <section className="card space-y-4">
            <h2 className="text-lg font-semibold">About you</h2>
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

          <section className="card">
            <h2 className="text-lg font-semibold">Experience (from your resume)</h2>
            <ul className="mt-3 space-y-3 text-sm">
              {p.experience.map((e, i) => (
                <li key={i}>
                  <div className="font-medium">
                    {e.title}, {e.company}
                  </div>
                  <div className="text-stone-500">
                    {e.start} – {e.end}
                    {e.location ? ` · ${e.location}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </ActionForm>
      )}
    </div>
  );
}
