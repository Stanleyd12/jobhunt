import { listSources } from "@/lib/store";
import { emailAccount, lastEmailSync } from "@/lib/email";
import { checkEmailNow, addByLink, addCompany, addSearch, importAlertEmail, removeSource, runSources } from "../actions";
import { ActionForm } from "@/components/ActionForm";

export const dynamic = "force-dynamic";

export default function SourcesPage() {
  const all = listSources();
  const searches = all.filter((s) => s.kind === "linkedin_search");
  const companies = all.filter((s) => s.kind === "company");
  const account = emailAccount();
  const mail = lastEmailSync();

  return (
    <div className="space-y-8">
      <div>
        <p className="eyebrow">Where we look</p>
        <h1 className="mt-1 text-4xl font-semibold">Job sources</h1>
        <p className="mt-2 max-w-2xl text-ink-2">
          Nothing to set up: I pick these from your profile and check them every day. Add your own if you like.
        </p>
      </div>

      <section className={`card space-y-4 ${account ? "" : "border-tang/50"}`} id="email">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold">Your email</h2>
          {account && <span className="chip-good">Connected: {account}</span>}
        </div>
        <p className="text-sm text-ink-2">
          With your email connected, the app picks up job alerts (LinkedIn, Indeed and others), moves your applications along when companies
          reply (received, interview, rejected, offer), and types in the codes job sites email you while sending. It reads your Inbox only,
          skips Spam, Promotions and anything that looks like a scam, and never sends, deletes or marks anything read. Short previews of new
          emails are sent to Claude to sort them.
        </p>
        {account ? (
          <>
            {mail && (
              <div className="text-sm text-muted">
                Last checked {new Date(mail.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.{" "}
                {mail.report.error
                  ? `Problem: ${mail.report.error}`
                  : `${mail.report.read} new, ${mail.report.alerts} alerts, ${mail.report.updates.length} updates.`}
              </div>
            )}
            {mail && mail.report.updates.length > 0 && (
              <ul className="space-y-1 text-sm">
                {mail.report.updates.map((u, i) => (
                  <li key={i}>
                    <strong>{u.company}</strong> {u.role ? `(${u.role})` : ""}: {u.summary}
                    {!u.matched && <span className="text-muted"> · not an application made in this app</span>}
                  </li>
                ))}
              </ul>
            )}
            {mail && mail.report.outreach.length > 0 && (
              <div className="text-sm">
                <p className="font-medium">Recruiters who reached out</p>
                <ul className="mt-1 space-y-1">
                  {mail.report.outreach.map((o, i) => (
                    <li key={i}>
                      {o.from}
                      {o.company ? ` (${o.company})` : ""}: {o.summary}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ActionForm action={checkEmailNow} submitLabel="Check email now" pendingLabel="Reading your inbox…" submitClassName="btn-ghost" />
            <p className="text-xs text-muted">It also checks by itself about once an hour while the app is open.</p>
          </>
        ) : (
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
            <li>
              Gmail: turn on 2-Step Verification, then make an app password at{" "}
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" className="link">
                myaccount.google.com/apppasswords
              </a>
              . (Outlook, Yahoo and iCloud have the same thing in their security settings.)
            </li>
            <li>
              Open the <code>.env</code> file in the app folder and add two lines: <code>JOBHUNT_EMAIL_USER=you@gmail.com</code> and{" "}
              <code>JOBHUNT_EMAIL_APP_PASSWORD=</code> followed by the app password.
            </li>
            <li>Restart the app. This box then says Connected.</li>
          </ol>
        )}
      </section>

      <section className="card space-y-4">
        <div>
          <h2 className="text-xl font-semibold">Companies we check directly</h2>
          <p className="mt-1 text-sm text-muted">
            Picked from what you&apos;re looking for, big names and smaller ones in the industries you want. Each search goes to their own
            hiring site (Greenhouse, Lever, Workday, Oracle or their own careers page) and looks for your roles, since new jobs show up there
            first. Change what you&apos;re looking for on the Jobs page and this list is picked again.
          </p>
        </div>
        {companies.length === 0 ? (
          <p className="text-sm text-ink-2">The next search picks companies for you.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {companies.map((c) => (
              <form key={c.id} action={removeSource} className="chip gap-1.5" title={c.config.why ?? ""}>
                <input type="hidden" name="id" value={c.id} />
                {c.label}
                <button className="text-muted hover:text-tang-dark" aria-label={`Remove ${c.label}`}>
                  ×
                </button>
              </form>
            ))}
          </div>
        )}
        <ActionForm action={addCompany} submitLabel="Add company" submitClassName="btn-ghost" className="border-t border-line pt-4">
          <input name="company" className="input" placeholder="A company you'd love to work for, e.g. Splice" />
          <input name="careers" className="input mt-2" placeholder="Their careers page, if you know it (optional), e.g. https://careers.spotify.com" />
        </ActionForm>
      </section>

      <section className="card space-y-4">
        <h2 className="text-xl font-semibold">LinkedIn searches</h2>
        {searches.length === 0 ? (
          <p className="text-sm text-ink-2">No searches yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {searches.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <div className="font-medium">
                    {s.label}
                    {s.auto && <span className="ml-2 rounded bg-paper-2 px-1.5 py-0.5 text-xs font-normal text-muted">from your profile</span>}
                  </div>
                  <div className="text-xs text-muted">Last run: {s.lastRunAt ?? "never"} · past week</div>
                </div>
                <div className="flex items-start gap-2">
                  <ActionForm action={runSources} submitLabel="Run" pendingLabel="Running… (a few minutes)" submitClassName="btn-ghost py-1">
                    <input type="hidden" name="id" value={s.id} />
                  </ActionForm>
                  <form action={removeSource} className="mt-3">
                    <input type="hidden" name="id" value={s.id} />
                    <button className="btn-ghost py-1 text-muted">Remove</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
        {searches.length > 1 && (
          <ActionForm action={runSources} submitLabel="Run all searches" pendingLabel="Running… this takes a few minutes" />
        )}

        <ActionForm action={addSearch} submitLabel="Add search" submitClassName="btn-ghost" className="border-t border-line pt-4">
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
        <h2 className="text-xl font-semibold">LinkedIn job alert emails</h2>
        <p className="mt-1 text-sm text-ink-2">
          Paste a LinkedIn job alert email, or upload it as a .eml file. The app pulls out every job in it.
        </p>
        <ActionForm action={importAlertEmail} submitLabel="Import jobs" pendingLabel="Importing…" className="mt-3">
          <textarea name="email" rows={4} className="input font-mono text-xs" placeholder="Paste the email here" />
          <input type="file" name="file" accept=".eml,.html,.txt" className="mt-2 text-sm" />
        </ActionForm>
      </section>

      <section className="card">
        <h2 className="text-xl font-semibold">Add one job by link</h2>
        <p className="mt-1 text-sm text-ink-2">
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
