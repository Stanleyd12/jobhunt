import "server-only";
import { getDb } from "./db";
import { syncInbox, type Email, type SyncReport } from "./email";
import { parseAlertEmail } from "./sources/linkedin";
import { detectAts } from "./ats/detect";
import { sameCompany } from "./ats/resolve";
import { ingestCompanyUrl, ingestLinkedInIds } from "./pipeline";
import { setApplicationStatus, type AppStatus } from "./store";

/** How far along each status is, so an older email never moves an application backwards. */
const RANK: Record<string, number> = { drafted: 0, sent: 1, viewed: 2, interview: 3, offer: 4, rejected: 4, ghosted: 1, withdrawn: 5 };

async function leadsFrom(mail: Email): Promise<number> {
  let added = 0;
  const ids = parseAlertEmail(mail.html || mail.text).slice(0, 20);
  if (ids.length) added += (await ingestLinkedInIds(ids)).new;
  // Links straight to company job boards (Greenhouse, Lever, Ashby...) in any alert email.
  const links = [...new Set([...(mail.html + " " + mail.text).matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]))];
  for (const url of links.slice(0, 200)) {
    const ref = detectAts(url);
    if (ref.ats === "other" || ref.ats === "linkedin" || !ref.board || !ref.jobId) continue;
    added += (await ingestCompanyUrl(url)).new;
    if (added > 40) break;
  }
  return added;
}

function applyUpdate(u: { company: string; role: string; status: string; summary: string; subject: string }): boolean {
  if (!u.company) return false;
  const apps = getDb()
    .prepare(
      `SELECT a.profile_id, a.job_id, a.status, j.company, j.title FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE a.status != 'drafted' ORDER BY a.sent_at DESC`,
    )
    .all() as { profile_id: number; job_id: number; status: string; company: string; title: string }[];
  const same = apps.filter((a) => sameCompany(a.company, u.company));
  if (!same.length) return false;
  // Several applications at one company: pick the one whose title matches the email best.
  const words = new Set(u.role.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const app = same.sort((a, b) => overlap(b.title) - overlap(a.title))[0];
  function overlap(t: string) {
    return t.toLowerCase().split(/\W+/).filter((w) => words.has(w)).length;
  }
  const next: AppStatus | null = u.status === "received" ? null : (u.status as AppStatus);
  const note = `From email: ${u.subject}`.slice(0, 200);
  if (next && RANK[next] > (RANK[app.status] ?? 0)) setApplicationStatus(app.profile_id, app.job_id, next, note);
  else {
    // Still worth a line in the history ("application received").
    const row = getDb().prepare("SELECT id FROM applications WHERE profile_id = ? AND job_id = ?").get(app.profile_id, app.job_id) as { id: number };
    getDb().prepare("INSERT INTO application_events (application_id, status, note) VALUES (?, ?, ?)").run(row.id, app.status, note);
  }
  return true;
}

const g = globalThis as unknown as { __jobhuntMail?: Promise<SyncReport> | null };

/** Check the inbox now (one at a time). */
export function checkInbox(): Promise<SyncReport> {
  if (!g.__jobhuntMail) {
    g.__jobhuntMail = syncInbox({ onLeads: leadsFrom, onUpdate: applyUpdate }).finally(() => {
      g.__jobhuntMail = null;
    });
  }
  return g.__jobhuntMail;
}

export function isCheckingInbox() {
  return !!g.__jobhuntMail;
}
