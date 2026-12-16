import { latestRun } from "@/lib/discovery";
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

/** One line about the background search: what it's doing now, or when it last ran. */
export function RunBanner({ withButton = true }: { withButton?: boolean }) {
  const run = latestRun();
  const running = run?.status === "running";
  if (running && run) {
    const p = run.progress;
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-teal-soft px-4 py-3 text-sm text-teal">
        <AutoRefresh active />
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-teal" />
        <span className="font-medium">Looking for jobs</span>
        <span className="truncate text-teal/80">{p.step}</span>
        <span className="ml-auto shrink-0 tabular-nums text-teal/80">{p.scored} found so far</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
      <span>
        {run
          ? `Last looked ${ago(run.finishedAt ?? run.startedAt)}: ${run.progress.scored} new job${run.progress.scored === 1 ? "" : "s"}${
              run.progress.throttled ? " (LinkedIn asked us to slow down, the rest come next time)" : ""
            }. Looks again every day.`
          : "No search yet."}
      </span>
      {withButton && <ActionForm action={findJobsNow} submitLabel="Look now" pendingLabel="Starting…" submitClassName="link" className="-mt-3" />}
    </div>
  );
}
