import Link from "next/link";
import { getProfile } from "@/lib/profile";
import { listApplications, listFeed, sentToday } from "@/lib/store";
import { deleteDraft, dismissEmailNews } from "./actions";
import { emailNews, listApplied } from "@/lib/applied";
import { DraftButton, draftLine } from "@/components/DraftStatus";
import { AutoRefresh } from "@/components/RunStatus";
import { DAILY_CAP, tidySendSessions } from "@/lib/apply";
import { sessionsNeedingYou } from "@/lib/apply/session";
import { maybeStartDailyRun } from "@/lib/discovery";
import { FitMeter, Monogram, StatusPill } from "@/components/ScoreBadge";
import { RunBanner } from "@/components/RunBanner";
import { StartForm } from "@/components/StartForm";
import { placeLine, shortDay } from "@/lib/jobfacts";

export const dynamic = "force-dynamic";

const money = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}K+` : `$${n}+`);
const REMOTE: Record<string, string> = {
  remote_only: "Remote only",
  remote_or_hybrid: "Remote or hybrid",
  any: "Remote, hybrid or on-site",
  onsite_only: "On-site",
};

export default function HomePage() {
  const profile = getProfile();
  if (!profile) return <StartForm first />;

  maybeStartDailyRun();
  const p = profile.data;
  const t = p.targets;
  const apps = listApplications(profile.id).filter((a) => a.status !== "drafted");
  const sentRows = listApplied(profile.id, "sent");
  const drafts = listApplied(profile.id, "drafts");
  const news = emailNews(profile.id);
  tidySendSessions();
  const needYou = sessionsNeedingYou(profile.id);
  const ready = listFeed(profile.id, 55)
    .filter((j) => !j.applicationStatus && j.score != null)
    .slice(0, 5);
  const count = (...s: string[]) => apps.filter((a) => s.includes(a.status)).length;
  const applied = apps.length;
  const stats = [
    { label: "Applied", value: applied },
    { label: "Heard back", value: count("viewed", "interview", "offer", "rejected") },
    { label: "Interviews", value: count("interview", "offer") },
    { label: "Offers", value: count("offer") },
  ];
  const stages = [
    { key: "sent", label: "Waiting", n: apps.filter((a) => a.status === "sent" && !a.stale).length, tone: "bg-ink" },
    { key: "viewed", label: "Viewed", n: count("viewed"), tone: "bg-teal/60" },
    { key: "interview", label: "Interview", n: count("interview"), tone: "bg-tang" },
    { key: "offer", label: "Offer", n: count("offer"), tone: "bg-teal" },
    { key: "rejected", label: "No", n: count("rejected", "withdrawn"), tone: "bg-line" },
    { key: "ghosted", label: "No reply in 3 weeks", n: count("ghosted") + apps.filter((a) => a.stale).length, tone: "bg-paper-2" },
  ];
  const chips = [
    ...t.roles.slice(0, 3),
    ...t.locations.slice(0, 4),
    REMOTE[t.remote],
    t.min_salary ? money(t.min_salary) : null,
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-12">
      {/* You */}
      <section className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="eyebrow">{p.track}</p>
          <h1 className="mt-2 text-4xl leading-tight font-semibold">{p.name || "Hi there"}</h1>
          <p className="mt-1 text-lg text-ink-2">{p.headline}</p>
          {p.summary && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-2">{p.summary}</p>}
          <div className="mt-4 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span key={c} className="chip">
                {c}
              </span>
            ))}
            {[...t.industries_preferred, ...t.interests].slice(0, 6).map((c) => (
              <span key={c} className="chip-good">
                {c}
              </span>
            ))}
          </div>
        </div>
        <Link href="/profile" className="btn-ghost justify-self-start">
          Edit profile
        </Link>
      </section>

      {needYou.length > 0 && (
        <section className="rounded-2xl border-2 border-tang bg-tang-soft/40 p-5">
          <h2 className="text-xl font-semibold">Needs you</h2>
          <ul className="mt-3 space-y-2">
            {needYou.map((n) => (
              <li key={n.jobId} className="flex flex-wrap items-center gap-3">
                <Monogram name={n.company} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {n.title} at {n.company}
                  </p>
                  <p className="text-sm text-ink-2">{n.message}</p>
                </div>
                <Link href={`/apply/${n.jobId}`} className="btn">
                  Take a look
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {news.length > 0 && (
        <section className="rounded-2xl border-2 border-teal bg-teal-soft/40 p-5">
          <h2 className="text-xl font-semibold">New from your email</h2>
          <ul className="mt-3 space-y-3">
            {news.slice(0, 6).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3">
                <Monogram name={e.company} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {e.title} at {e.company}
                  </p>
                  <p className="text-sm text-ink-2">
                    {shortDay(e.receivedAt)}: {e.summary || e.subject}
                  </p>
                </div>
                <StatusPill status={e.status} />
                <Link href={`/applied/${e.jobId}`} className="btn">
                  See it
                </Link>
                <form action={dismissEmailNews}>
                  <input type="hidden" name="id" value={e.id} />
                  <button className="btn-ghost text-muted">Got it</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Ready to apply */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold">Ready to apply</h2>
            <p className="text-sm text-muted">Your best new matches. {sentToday(profile.id)} of {DAILY_CAP} sent today.</p>
          </div>
          {ready.length > 0 && (
            <Link href="/apply" className="btn-accent">
              Start applying →
            </Link>
          )}
        </div>
        <div className="mt-3">
          <RunBanner />
        </div>
        {ready.length === 0 ? (
          <div className="card mt-4 text-sm text-ink-2">
            Nothing new yet. I&apos;m searching in the background; new matches land here as soon as they&apos;re scored.
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
            {ready.map((j) => (
              <li key={j.id} className="flex items-center gap-4 px-5 py-4">
                <Monogram name={j.company} />
                <div className="min-w-0 flex-1">
                  <Link href={`/apply/${j.id}`} className="font-medium hover:underline">
                    {j.title}
                  </Link>
                  <p className="truncate text-sm text-muted">
                    {j.company}
                    {j.summary ? ` · ${j.summary}` : ""}
                  </p>
                  <div className="mt-1">
                    <FitMeter score={j.score} dealbreakers={j.dealbreakers.length} postedAt={j.postedAt} />
                  </div>
                </div>
                <div className="text-right">
                  <p className={j.pay ? "serif text-xl leading-none font-semibold" : "text-xs text-muted"}>{j.pay ? j.pay.label : "Pay not listed"}</p>
                  <p className="mt-1 text-xs font-medium text-ink-2">
                    {placeLine(j.location, j.workplace)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm">
          <Link href="/jobs" className="link">
            See all jobs
          </Link>
        </p>
      </section>

      {/* How it's going */}
      <section>
        <h2 className="text-2xl font-semibold">How it&apos;s going</h2>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="card py-4">
              <div className="serif text-4xl font-semibold tabular-nums">{s.value}</div>
              <div className="mt-1 text-sm text-muted">{s.label}</div>
            </div>
          ))}
        </div>
        {applied > 0 && (
          <div className="mt-4">
            <div className="flex h-3 overflow-hidden rounded-full bg-paper-2">
              {stages
                .filter((s) => s.n > 0)
                .map((s) => (
                  <div key={s.key} className={s.tone} style={{ width: `${(s.n / applied) * 100}%` }} title={`${s.label}: ${s.n}`} />
                ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              {stages
                .filter((s) => s.n > 0)
                .map((s) => (
                  <span key={s.key} className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${s.tone}`} />
                    {s.label} {s.n}
                  </span>
                ))}
            </div>
          </div>
        )}
      </section>

      {/* Drafts: started but not sent. Kept apart so they don't count as applications. */}
      {drafts.length > 0 && (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-2xl font-semibold">Drafts</h2>
            <Link href="/applied?tab=drafts" className="link text-sm">
              All {drafts.length} drafts
            </Link>
          </div>
          <p className="text-sm text-muted">Started but not sent yet.</p>
          <AutoRefresh active={drafts.some((d) => d.draftState === "queued" || d.draftState === "drafting")} everyMs={5000} />
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
            {drafts.slice(0, 6).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                <Monogram name={a.company} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{a.title}</p>
                  <p className="truncate text-sm text-muted">{a.company}</p>
                  <p className={`truncate text-sm ${draftLine(a).tone}`}>
                    {draftLine(a).text} · started {shortDay(a.createdAt)}
                  </p>
                </div>
                <DraftButton a={a} />
                <form action={deleteDraft}>
                  <input type="hidden" name="jobId" value={a.jobId} />
                  <button className="btn-ghost text-muted">Delete</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Your applications: only ones actually sent */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold">Your applications</h2>
          {sentRows.length > 0 && (
            <Link href="/applied" className="link text-sm">
              See all {sentRows.length}
            </Link>
          )}
        </div>
        {sentRows.length === 0 ? (
          <p className="mt-3 text-sm text-ink-2">Nothing sent yet. When you apply, it shows up here with where it stands and any emails about it.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
            {sentRows.slice(0, 6).map((a) => (
              <li key={a.id}>
                <Link href={`/applied/${a.jobId}`} className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-paper-2">
                  <Monogram name={a.company} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{a.title}</p>
                    <p className="truncate text-sm text-muted">
                      {a.company}
                      {a.sentAt ? ` · sent ${shortDay(a.sentAt)}` : ""}
                    </p>
                    {a.lastEmail && (
                      <p className={`mt-1 truncate text-sm ${a.unseen ? "font-medium text-tang-dark" : "text-ink-2"}`}>
                        ✉ {a.lastEmail.summary || a.lastEmail.subject}
                      </p>
                    )}
                  </div>
                  {a.unseen > 0 && <span className="chip bg-tang text-white">{a.unseen} new</span>}
                  <StatusPill status={a.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
