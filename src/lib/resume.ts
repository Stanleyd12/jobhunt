import "server-only";
import type { Profile } from "./profile";
import { launchBrowser } from "./apply/browser";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A plain, ATS-friendly one-column resume built from the profile. */
export function resumeHtml(p: Profile): string {
  const contact = [p.location, p.email, p.phone, ...p.links.map((l) => l.url)].filter(Boolean).map(esc).join(" · ");
  const exp = p.experience
    .map(
      (e) => `<section class="item">
  <div class="row"><strong>${esc(e.title)}</strong>${e.company ? `, ${esc(e.company)}` : ""}<span>${esc([e.start, e.end].filter(Boolean).join(" – "))}</span></div>
  ${e.location ? `<div class="muted">${esc(e.location)}</div>` : ""}
  <ul>${e.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>
</section>`,
    )
    .join("");
  const edu = p.education
    .map(
      (e) =>
        `<div class="row"><span><strong>${esc(e.school)}</strong>${e.degree || e.field ? `, ${esc([e.degree, e.field].filter(Boolean).join(" in "))}` : ""}</span><span>${esc([e.start, e.end].filter(Boolean).join(" – "))}</span></div>`,
    )
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(p.name)} resume</title><style>
  body { font: 10.5pt/1.4 Georgia, "Times New Roman", serif; color: #1c1a17; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 2pt; } h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .08em; border-bottom: 1px solid #999; margin: 14pt 0 6pt; }
  .muted { color: #555; } .row { display: flex; justify-content: space-between; gap: 12pt; } .item { margin-bottom: 8pt; }
  ul { margin: 3pt 0 0 14pt; padding: 0; } li { margin: 1pt 0; }
</style></head><body>
<h1>${esc(p.name)}</h1>
<div class="muted">${contact}</div>
${p.summary ? `<h2>Summary</h2><p>${esc(p.summary)}</p>` : ""}
${p.skills.length ? `<h2>Skills</h2><p>${p.skills.map(esc).join(", ")}</p>` : ""}
${exp ? `<h2>Experience</h2>${exp}` : ""}
${edu ? `<h2>Education</h2>${edu}` : ""}
</body></html>`;
}

/** Print the profile's resume to PDF with the user's own Chrome or Edge. */
export async function resumePdf(p: Profile): Promise<{ name: string; type: string; bytes: Buffer }> {
  const browser = await launchBrowser({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(resumeHtml(p), { waitUntil: "load" });
    const bytes = await page.pdf({ format: "Letter", margin: { top: "0.6in", bottom: "0.6in", left: "0.7in", right: "0.7in" } });
    const safe = (p.name || "resume").replace(/[^\w ]+/g, "").trim().replace(/\s+/g, "_") || "resume";
    return { name: `${safe}_${(p.track || "resume").replace(/[^\w]+/g, "_")}.pdf`, type: "application/pdf", bytes: Buffer.from(bytes) };
  } finally {
    await browser.close();
  }
}
