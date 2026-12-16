import { matchStrength, STRENGTH_LABEL, type Strength } from "@/lib/strength";

/** Fit drawn as a short bar plus a plain-words label, instead of a percentage badge. */
export function FitMeter({ score, dealbreakers = 0, postedAt = null }: { score: number | null; dealbreakers?: number; postedAt?: string | null }) {
  const s = matchStrength(score, dealbreakers, postedAt);
  if (s == null || score == null) return <span className="text-xs text-muted">Scoring…</span>;
  const tone: Record<Strength, string> = { high: "bg-teal", medium: "bg-amber-ink/70", low: "bg-muted/50" };
  const text: Record<Strength, string> = { high: "text-teal", medium: "text-amber-ink", low: "text-muted" };
  return (
    <div className="flex items-center gap-2" title={`${score}% fit`}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-paper-2">
        <div className={`h-full rounded-full ${tone[s]}`} style={{ width: `${Math.max(6, score)}%` }} />
      </div>
      <span className={`text-xs font-semibold ${text[s]}`}>{STRENGTH_LABEL[s]}</span>
    </div>
  );
}

/** Kept for older pages: same look as FitMeter. */
export function ScoreBadge({ score }: { score: number | null }) {
  return <FitMeter score={score} />;
}

const STATUS_TONE: Record<string, string> = {
  drafted: "bg-paper-2 text-ink-2",
  sent: "bg-ink text-paper",
  received: "bg-paper-2 text-ink",
  viewed: "bg-teal-soft text-teal",
  interview: "bg-tang-soft text-tang-dark",
  offer: "bg-teal text-white",
  rejected: "bg-paper-2 text-muted line-through",
  ghosted: "bg-paper-2 text-muted",
  withdrawn: "bg-paper-2 text-muted",
};

const STATUS_WORD: Record<string, string> = {
  drafted: "Draft",
  sent: "Sent",
  received: "They got it",
  viewed: "Viewed",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  ghosted: "No reply",
  withdrawn: "Withdrawn",
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_TONE[status] ?? ""}`}>{STATUS_WORD[status] ?? status}</span>
  );
}

const MONO_TONES = ["bg-teal text-white", "bg-tang text-white", "bg-ink text-paper", "bg-amber-ink text-white", "bg-teal-soft text-teal", "bg-tang-soft text-tang-dark"];

/** A company's initial in a coloured square, so the list is easy to scan without loading logos from elsewhere. */
export function Monogram({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const letter = (name.match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase();
  const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const dims = size === "lg" ? "h-12 w-12 text-xl" : "h-10 w-10 text-lg";
  return (
    <span className={`serif inline-flex shrink-0 items-center justify-center rounded-xl font-semibold ${dims} ${MONO_TONES[hash % MONO_TONES.length]}`}>
      {letter}
    </span>
  );
}
