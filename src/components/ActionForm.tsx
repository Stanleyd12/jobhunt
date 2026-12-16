"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/actions";

/** A form bound to a server action that shows the action's message and a pending label. */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  children,
  className,
  submitClassName = "btn",
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  pendingLabel?: string;
  children?: React.ReactNode;
  className?: string;
  submitClassName?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={submitClassName} disabled={pending}>
          {pending ? (pendingLabel ?? "Working…") : submitLabel}
        </button>
        {state && (
          <p className={`text-sm ${state.ok ? "text-emerald-700" : "text-red-700"}`} role="status">
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
