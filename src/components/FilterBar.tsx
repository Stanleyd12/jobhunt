"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

const DAYS = [
  { v: "1", label: "Last 24 hours" },
  { v: "3", label: "Last 3 days" },
  { v: "7", label: "Last week" },
  { v: "14", label: "Last 2 weeks" },
  { v: "30", label: "Last month" },
  { v: "0", label: "Any time" },
];
const PAY = [
  { v: "", label: "Any pay" },
  { v: "80000", label: "$80K+" },
  { v: "100000", label: "$100K+" },
  { v: "120000", label: "$120K+" },
  { v: "150000", label: "$150K+" },
  { v: "200000", label: "$200K+" },
];

/** Sort and filter controls for the Jobs list. Each change updates the URL, so filters survive a refresh. */
export function FilterBar({ places, defaults }: { places: string[]; defaults: Record<string, string> }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? defaults[k] ?? "";

  function set(k: string, v: string) {
    const next = new URLSearchParams(params.toString());
    if (v === "" || v === defaults[k]) next.delete(k);
    else next.set(k, v);
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  }

  const select = "pill-select";
  const hasFilters = ["where", "place", "pay", "paid", "quick", "min", "new"].some((k) => params.get(k)) || get("days") !== defaults.days;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line p-1 text-sm">
          {[
            { v: "best", label: "Best match" },
            { v: "new", label: "Newest" },
            { v: "pay", label: "Highest pay" },
          ].map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => set("sort", o.v)}
              className={`rounded-full px-3.5 py-1.5 ${get("sort") === o.v ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="flex rounded-full border border-line p-1 text-sm">
          {[
            { v: "", label: "Anywhere" },
            { v: "remote", label: "Remote" },
            { v: "hybrid", label: "Hybrid" },
            { v: "onsite", label: "On-site" },
          ].map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => set("where", o.v)}
              className={`rounded-full px-3.5 py-1.5 ${get("where") === o.v ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Posted" value={get("days")} onChange={(e) => set("days", e.target.value)} className={select}>
          {DAYS.map((d) => (
            <option key={d.v} value={d.v}>
              {d.label}
            </option>
          ))}
        </select>
        <select aria-label="Pay" value={get("pay")} onChange={(e) => set("pay", e.target.value)} className={select}>
          {PAY.map((d) => (
            <option key={d.v} value={d.v}>
              {d.label}
            </option>
          ))}
        </select>
        <select aria-label="City" value={get("place")} onChange={(e) => set("place", e.target.value)} className={select}>
          <option value="">Any city</option>
          {places.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <select aria-label="Match" value={get("min")} onChange={(e) => set("min", e.target.value)} className={select}>
          <option value="">Good matches and up</option>
          <option value="70">Strong matches only</option>
          <option value="0">Include long shots</option>
        </select>
        <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm">
          <input type="checkbox" checked={get("paid") === "1"} onChange={(e) => set("paid", e.target.checked ? "1" : "")} />
          Pay listed
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm">
          <input type="checkbox" checked={get("quick") === "1"} onChange={(e) => set("quick", e.target.checked ? "1" : "")} />
          Quick apply only
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm">
          <input type="checkbox" checked={get("new") === "1"} onChange={(e) => set("new", e.target.checked ? "1" : "")} />
          Only from the latest search
        </label>
        {hasFilters && (
          <button type="button" onClick={() => router.replace(pathname, { scroll: false })} className="link">
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
