export function ScoreBadge({ score }: { score: number | null }) {
  if (score == null) return <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-500">not scored</span>;
  const tone =
    score >= 80
      ? "bg-emerald-100 text-emerald-800"
      : score >= 60
        ? "bg-amber-100 text-amber-800"
        : "bg-stone-100 text-stone-600";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${tone}`}>{score}% fit</span>;
}

const STATUS_TONE: Record<string, string> = {
  drafted: "bg-stone-100 text-stone-700",
  sent: "bg-sky-100 text-sky-800",
  viewed: "bg-indigo-100 text-indigo-800",
  interview: "bg-amber-100 text-amber-800",
  offer: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700",
  ghosted: "bg-stone-200 text-stone-600",
  withdrawn: "bg-stone-200 text-stone-600",
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_TONE[status] ?? ""}`}>{status}</span>
  );
}
