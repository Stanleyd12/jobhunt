import { listSources } from "@/lib/store";
import { addByLink, addSearch, importAlertEmail, removeSource, runSources } from "../actions";
import { ActionForm } from "@/components/ActionForm";

export const dynamic = "force-dynamic";

export default function SourcesPage() {
  const searches = listSources().filter((s) => s.kind === "linkedin_search");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Where jobs come from</h1>
        <p className="mt-1 max-w-2xl text-sm text-stone-600">
          You don&apos;t need to set anything up here: the app makes its own LinkedIn searches from your profile and runs them
          daily. Add your own searches, alert emails or single links if you want more. LinkedIn is read the way a logged-out
          visitor sees it, slowly, and never with your account.
        </p>
      </div>

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">LinkedIn searches</h2>
        {searches.length === 0 ? (
          <p className="text-sm text-stone-600">No searches yet.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {searches.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <div className="font-medium">
                    {s.label}
                    {s.auto && <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 text-xs font-normal text-stone-500">from your profile</span>}
                  </div>
                  <div className="text-xs text-stone-500">Last run: {s.lastRunAt ?? "never"} · past 24 hours</div>
                </div>
                <div className="flex items-start gap-2">
                  <ActionForm action={runSources} submitLabel="Run" pendingLabel="Running… (a few minutes)" submitClassName="btn-ghost py-1">
                    <input type="hidden" name="id" value={s.id} />
                  </ActionForm>
                  <form action={removeSource} className="mt-3">
                    <input type="hidden" name="id" value={s.id} />
                    <button className="btn-ghost py-1 text-stone-500">Remove</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
        {searches.length > 1 && (
          <ActionForm action={runSources} submitLabel="Run all searches" pendingLabel="Running… this takes a few minutes" />
        )}

        <ActionForm action={addSearch} submitLabel="Add search" submitClassName="btn-ghost" className="border-t border-stone-100 pt-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="keywords">Title or keywords</label>
              <input id="keywords" name="keywords" className="input" placeholder="Audio software engineer" />
            </div>
            <div>
              <label className="label" htmlFor="location">Location</label>
              <input id="location" name="location" className="input" placeholder="Tampa, Florida" />
            </div>
            <div>
              <label className="label" htmlFor="workplace">Workplace</label>
              <select id="workplace" name="workplace" className="input">
                <option value="">Any</option>
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </div>
          </div>
        </ActionForm>
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold">LinkedIn job alert emails</h2>
        <p className="mt-1 text-sm text-stone-600">
          Paste a LinkedIn job alert email, or upload it as a .eml file. The app pulls out every job in it.
        </p>
        <ActionForm action={importAlertEmail} submitLabel="Import jobs" pendingLabel="Importing…" className="mt-3">
          <textarea name="email" rows={4} className="input font-mono text-xs" placeholder="Paste the email here" />
          <input type="file" name="file" accept=".eml,.html,.txt" className="mt-2 text-sm" />
        </ActionForm>
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold">Add one job by link</h2>
        <p className="mt-1 text-sm text-stone-600">
          A LinkedIn job link, or a posting on Greenhouse, Lever, Ashby, Workable, SmartRecruiters or a company careers page.
        </p>
        <ActionForm action={addByLink} submitLabel="Add job" pendingLabel="Adding…" className="mt-3">
          <input name="url" className="input" placeholder="https://..." />
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <input name="title" className="input" placeholder="Job title (only needed for other sites)" />
            <input name="company" className="input" placeholder="Company (only needed for other sites)" />
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
