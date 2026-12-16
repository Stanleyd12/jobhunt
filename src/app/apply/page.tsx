import { canQuickApply } from "@/lib/ats/types";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getProfile } from "@/lib/profile";
import { listFeed } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Apply session: always opens the best job you haven't dealt with yet. */
export default async function ApplySession({ searchParams }: PageProps<"/apply">) {
  const profile = getProfile();
  if (!profile) redirect("/");
  const sp = await searchParams;
  const queue = listFeed(profile.id, 50).filter((j) => j.score != null && (!j.applicationStatus || j.applicationStatus === "drafted"));
  // Jobs Quick apply can fill go first.
  queue.sort((a, b) => Number(!canQuickApply(a.ats)) - Number(!canQuickApply(b.ats)) || (b.score ?? 0) - (a.score ?? 0));
  const next = queue[0];
  if (next) redirect(`/apply/${next.id}${sp.sent ? "?sent=1" : ""}`);
  return (
    <div className="mx-auto max-w-xl py-10 text-center">
      <p className="eyebrow">Apply</p>
      <h1 className="mt-2 text-3xl font-semibold">{sp.sent ? "Sent. That's everything for now." : "You're all caught up."}</h1>
      <p className="mt-3 text-ink-2">New matches show up as the daily search finds them.</p>
      <Link href="/" className="btn mt-6">
        Back home
      </Link>
    </div>
  );
}
