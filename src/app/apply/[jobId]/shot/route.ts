import { getProfile } from "@/lib/profile";
import { sessionShot } from "@/lib/apply/session";

/** The latest picture of the Send window for this job. */
export async function GET(_: Request, ctx: RouteContext<"/apply/[jobId]/shot">) {
  const { jobId } = await ctx.params;
  const p = getProfile();
  const img = p ? sessionShot(p.id, Number(jobId)) : null;
  if (!img) return new Response("No picture", { status: 404 });
  return new Response(new Uint8Array(img), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
}
