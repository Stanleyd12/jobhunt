import type { SendSession, SendState } from "@/lib/apply/session";
import { AutoRefresh } from "./RunStatus";

const TONE: Record<SendState, string> = {
  filling: "border-teal/40",
  checking: "border-teal/40",
  waiting: "border-tang",
  code: "border-tang",
  captcha: "border-tang",
  errors: "border-tang",
  needs_more: "border-tang",
  closed: "border-line",
  failed: "border-tang",
  sent: "border-teal",
};

const TITLE: Record<SendState, string> = {
  filling: "Filling in the form…",
  checking: "Waiting for the site…",
  waiting: "Waiting for you to press submit",
  code: "Needs the code from your email",
  captcha: "Needs you: CAPTCHA",
  errors: "Needs you: the site wants something fixed",
  needs_more: "Needs you",
  closed: "Window closed",
  failed: "Something went wrong",
  sent: "Sent",
};

/** Live report from the Send browser window. */
export function SendWindow({ s, jobId }: { s: SendSession; jobId: number }) {
  const live = s.active && !["sent", "closed"].includes(s.state);
  const needsYou = ["waiting", "code", "captcha", "errors", "needs_more", "failed"].includes(s.state);
  return (
    <div className={`card border-2 ${TONE[s.state]}`}>
      <AutoRefresh active={live} everyMs={3000} />
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Browser window</p>
          <p className={`mt-1 text-lg font-semibold ${needsYou ? "text-tang-dark" : s.state === "sent" ? "text-teal" : ""}`}>
            {live && !needsYou && <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-teal" />}
            {TITLE[s.state]}
          </p>
          <p className="mt-1 text-sm text-ink-2">{s.message}</p>
          {s.details.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm text-tang-dark">
              {s.details.map((d) => (
                <li key={d}>• {d}</li>
              ))}
            </ul>
          )}
          {s.state === "closed" && <p className="mt-2 text-sm text-ink-2">Press Send application below to open it again with your answers.</p>}
          {live && needsYou && <p className="mt-2 text-xs text-muted">Switch to the browser window to finish. This updates by itself.</p>}
          {s.log.length > 1 && (
            <details className="mt-3 text-xs text-muted">
              <summary className="cursor-pointer">What happened</summary>
              <ol className="mt-1 space-y-0.5">
                {s.log.map((l, i) => (
                  <li key={i}>
                    {new Date(l.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {l.text}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
        {s.hasShot && (
          <a href={`/apply/${jobId}/shot`} target="_blank" className="block w-64 shrink-0 overflow-hidden rounded-xl border border-line">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/apply/${jobId}/shot?t=${encodeURIComponent(s.updatedAt)}`} alt="What the browser window shows" className="w-full" />
          </a>
        )}
      </div>
    </div>
  );
}
