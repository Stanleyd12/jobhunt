import Link from "next/link";
import type { AppliedRow } from "@/lib/applied";

/** The one line under a draft: being written, failed, ready, or a site you apply on yourself. */
export function draftLine(a: AppliedRow): { text: string; tone: string } {
  if (a.draftState === "drafting") return { text: "Writing the draft now…", tone: "text-teal" };
  if (a.draftState === "queued") return { text: "In line to be drafted…", tone: "text-teal" };
  if (a.draftState === "failed") return { text: `The draft didn't work: ${a.draftError ?? "unknown error"}`, tone: "text-tang-dark" };
  if (a.hasDraft) return { text: "Draft ready: check it and send", tone: "text-ink-2" };
  if (!a.fillable) return { text: "Saved for later: you apply on their site", tone: "text-muted" };
  return { text: "Not drafted yet", tone: "text-muted" };
}

/** The main button for a draft. */
export function DraftButton({ a }: { a: AppliedRow }) {
  if (a.draftState === "queued" || a.draftState === "drafting") return <span className="chip chip-good">Drafting…</span>;
  return (
    <Link href={`/apply/${a.jobId}`} className="btn">
      {a.draftState === "failed" ? "Open" : a.hasDraft ? "Finish" : a.fillable ? "Draft it" : "Open"}
    </Link>
  );
}
