"use client";

import { startTransition, useActionState, useRef } from "react";
import { saveOrSend } from "../actions";

/**
 * The editable draft. Submitted by hand rather than through the form's `action` prop: React resets a form after
 * an action-prop submit, which put the old answers back on screen and then sent those stale values on the next
 * click. Here the fields keep exactly what you typed.
 */
export function PreviewForm({
  jobId,
  children,
  sendDisabledReason,
  missingCount,
}: {
  jobId: number;
  children: React.ReactNode;
  sendDisabledReason: string | null;
  missingCount: number;
}) {
  const [state, action, pending] = useActionState(saveOrSend, null);
  const formRef = useRef<HTMLFormElement>(null);

  function submit(intent: "save" | "send") {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    data.set("intent", intent);
    startTransition(() => action(data));
  }

  return (
    <form
      ref={formRef}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit("save");
      }}
    >
      <input type="hidden" name="jobId" value={jobId} />
      {children}
      <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-line bg-paper/95 px-6 py-4 backdrop-blur">
        <button type="button" onClick={() => submit("send")} className="btn-accent" disabled={pending || !!sendDisabledReason}>
          {pending ? "Working…" : "Send application"}
        </button>
        <button type="button" onClick={() => submit("save")} className="btn-ghost" disabled={pending}>
          Save changes
        </button>
        {!state && !pending && (sendDisabledReason || missingCount > 0) && (
          <p className="text-sm text-amber-ink">
            {sendDisabledReason ?? `${missingCount} required question${missingCount === 1 ? "" : "s"} still empty (marked below). Send saves first and tells you if anything is missing.`}
          </p>
        )}
        {state && !pending && <p className={`text-sm ${state.ok ? "text-teal" : "text-tang-dark"}`}>{state.message}</p>}
        {pending && <p className="text-sm text-muted">Saving{" "}your answers… if you pressed Send, a browser window opens and fills the form. Don&apos;t close it.</p>}
      </div>
    </form>
  );
}
