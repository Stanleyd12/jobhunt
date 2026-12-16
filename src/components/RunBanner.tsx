import { latestRun, type RunPhase, type RunProgress } from "@/lib/discovery";
import { AutoRefresh } from "./RunStatus";
import { ActionForm } from "./ActionForm";
import { findJobsNow } from "@/app/actions";

function ago(sqlTime: string): string {
  const mins = Math.round((Date.now() - Date.parse(sqlTime.replace(" ", "T") + "Z")) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

const STAGES: { label: string; phases: RunPhase[] }[] = [
  { label: "Inbox and plan", phases: ["email", "planning", "rechecking"] },
  { label: "Company career sites", phases: ["boards", "scoring"] },
  { label: "Job sites", phases: ["sites"] },
  { label: "LinkedIn", phases: ["linkedin", "checking"] },
  { label: "Done", phases: ["done"] },
];

const PHASE_WORD: Record<RunPhase, string> = {
  email: "Reading your inbox",
  planning: "Picking companies and searches",
  rechecking: "Rechecking jobs against what you want now",
  sites: "Searching remote job sites",
  boards: "Checking company career sites",
  scoring: "Reading and scoring jobs",
  linkedin: "Searching LinkedIn",
  checking: "Finding LinkedIn jobs on company sites",
  done: "Finishing up",
};

function Live({ p, startedAt }: { p: RunProgress; startedAt: string }) {
  const phase = p.phase ?? "planning";
  const current = STAGES.findIndex((s) => s.phases.includes(phase));
  const pct = p.phaseTotal ? Math.round(((p.phaseDone ?? 0) / p.phaseTotal) * 100) : null;
  return (
    <div className="card border-teal/40">
      <AutoRefresh active />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal/60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-teal" />
          </span>
          <span className="font-semibold">Looking for jobs</span>
          <span className="text-sm text-muted">started {ago(startedAt)}</span>
        </div>
        <span className="text-sm text-ink-2">
          <strong className="serif text-lg tabular-nums">{p.scored}</strong> jobs scored so far
        </span>
      </div>

      {/* Stages */}
      <ol className="mt-4 grid grid-cols-4 gap-2">
        {STAGES.map((s, i) => (
          <li key={s.label}>
            <div className={`h-1.5 rounded-full ${i < current ? "bg-teal" : i === current ? "bg-teal/40" : "bg-paper-2"}`}>
              {i === current && pct != null && <div className="h-full rounded-full bg-teal transition-all" style={{ width: `${pct}%` }} />}
            </div>
            <p className={`mt-1.5 text-xs ${i === current ? "font-semibold text-ink" : i < current ? "text-teal" : "text-muted"}`}>
              {i < current ? "✓ " : ""}
              {s.label}
            </p>
          </li>
        ))}
      </ol>

      {/* Right now */}
      <div className="mt-4 rounded-xl bg-paper px-4 py-3">
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">
          {PHASE_WORD[phase]}
          {p.phaseTotal ? ` · ${p.phaseDone ?? 0} of ${p.phaseTotal}` : ""}
        </p>
        <p className="mt-1 text-sm">{p.step}</p>
      </div>

      {/* What just happened */}
      {(p.log?.length ?? 0) > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {p.log!.map((line, i) => (
            <li key={i} className={`flex gap-2 ${i === 0 ? "text-ink" : "text-muted"}`}>
              <span className={line.startsWith("Strong") ? "text-teal" : line.startsWith("Good") ? "text-amber-ink" : "text-muted"}>•</span>
              {line}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">New matches appear below as soon as they&apos;re scored. You can leave this page; it keeps going.</p>
    </div>
  );
}

/** The background search: a live step-by-step view while it runs, or one line about the last run. */
export function RunBanner({ withButton = true }: { withButton?: boolean }) {
  const run = latestRun();
  if (run?.status === "running") return <Live p={run.progress} startedAt={run.startedAt} />;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
      <span>
        {run
          ? run.status === "failed"
            ? `Last search stopped ${ago(run.finishedAt ?? run.startedAt)}: ${run.progress.errors.at(-1) ?? "unknown problem"}.`
            : `Last looked ${ago(run.finishedAt ?? run.startedAt)}: ${run.progress.scored} new job${run.progress.scored === 1 ? "" : "s"}${
                run.progress.throttled ? " (LinkedIn asked us to slow down, the rest come next time)" : ""
              }. Looks again every day.`
          : "No search yet."}
      </span>
      {withButton && <ActionForm action={findJobsNow} submitLabel="Look now" pendingLabel="Starting…" submitClassName="link" className="-mt-3" />}
    </div>
  );
}
