import { getProfile, getResumeFile } from "@/lib/profile";

/** Download the open track's resume. */
export async function GET() {
  const p = getProfile();
  const file = p ? getResumeFile(p.id) : null;
  if (!file) return new Response("No resume yet", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "Content-Disposition": `inline; filename="${file.name.replace(/"/g, "")}"`,
    },
  });
}
