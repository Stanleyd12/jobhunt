"use client";

import { useActionState } from "react";
import { saveOrSend } from "../actions";

export function PreviewForm({
  jobId,
  children,
  sendDisabledReason,
}: {
  jobId: number;
  children: React.ReactNode;
  sendDisabledReason: string | null;
}) {
  const [state, action, pending] = useActionState(saveOrSend, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="jobId" value={jobId} />
      {children}
      <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-line bg-paper/95 px-6 py-4 backdrop-blur">
        <button type="submit" name="intent" value="send" className="btn-accent" disabled={pending || !!sendDisabledReason}>
          {pending ? "Working…" : "Send application"}
        </button>
        <button type="submit" name="intent" value="save" className="btn-ghost" disabled={pending}>
          Save changes
        </button>
        {sendDisabledReason && !state && <p className="text-sm text-amber-ink">{sendDisabledReason}</p>}
        {state && <p className={`text-sm ${state.ok ? "text-teal" : "text-tang-dark"}`}>{state.message}</p>}
        {pending && <p className="text-sm text-muted">A browser window opens and fills the form. Don&apos;t close it.</p>}
      </div>
    </form>
  );
}
