import "server-only";
import { getDb, parseJson } from "../db";

/** The Send window's latest state, as the app shows it. */
export type SendState = "filling" | "waiting" | "checking" | "code" | "captcha" | "errors" | "needs_more" | "sent" | "closed" | "failed";

export interface SendSession {
  jobId: number;
  state: SendState;
  message: string;
  details: string[];
  log: { at: string; text: string }[];
  hasShot: boolean;
  active: boolean;
  updatedAt: string;
}

export const NEEDS_YOU: SendState[] = ["waiting", "code", "captcha", "errors", "needs_more", "closed", "failed"];

export function startSession(profileId: number, jobId: number) {
  getDb()
    .prepare(
      `INSERT INTO send_sessions (profile_id, job_id, state, message, details, log, shot, active) VALUES (?, ?, 'filling', 'Opening the form', '[]', '[]', NULL, 1)
       ON CONFLICT (profile_id, job_id) DO UPDATE SET state = 'filling', message = 'Opening the form', details = '[]', log = '[]', shot = NULL,
         active = 1, started_at = datetime('now'), updated_at = datetime('now')`,
    )
    .run(profileId, jobId);
}

export function updateSession(
  profileId: number,
  jobId: number,
  u: { state: SendState; message: string; details?: string[]; shot?: Buffer | null; active?: boolean },
) {
  const db = getDb();
  const row = db.prepare("SELECT state, message, log FROM send_sessions WHERE profile_id = ? AND job_id = ?").get(profileId, jobId) as
    | { state: string; message: string; log: string }
    | undefined;
  if (!row) return;
  const log = parseJson<{ at: string; text: string }[]>(row.log, []);
  if (row.message !== u.message) log.push({ at: new Date().toISOString(), text: u.message });
  db.prepare(
    `UPDATE send_sessions SET state = ?, message = ?, details = ?, log = ?, shot = COALESCE(?, shot), active = ?, updated_at = datetime('now')
     WHERE profile_id = ? AND job_id = ?`,
  ).run(u.state, u.message, JSON.stringify(u.details ?? []), JSON.stringify(log.slice(-30)), u.shot ?? null, u.active === false ? 0 : 1, profileId, jobId);
}

function toSession(r: Record<string, unknown>): SendSession {
  return {
    jobId: Number(r.job_id),
    state: r.state as SendState,
    message: String(r.message),
    details: parseJson<string[]>(r.details, []),
    log: parseJson<{ at: string; text: string }[]>(r.log, []),
    hasShot: r.has_shot === 1,
    active: r.active === 1,
    updatedAt: String(r.updated_at),
  };
}

export function getSession(profileId: number, jobId: number): SendSession | null {
  const r = getDb()
    .prepare("SELECT job_id, state, message, details, log, shot IS NOT NULL AS has_shot, active, updated_at FROM send_sessions WHERE profile_id = ? AND job_id = ?")
    .get(profileId, jobId) as Record<string, unknown> | undefined;
  return r ? toSession(r) : null;
}

/** Applications whose Send window needs the person (shown on Home). */
export function sessionsNeedingYou(profileId: number): (SendSession & { title: string; company: string })[] {
  const rows = getDb()
    .prepare(
      `SELECT s.job_id, s.state, s.message, s.details, s.log, s.shot IS NOT NULL AS has_shot, s.active, s.updated_at, j.title, j.company
       FROM send_sessions s JOIN jobs j ON j.id = s.job_id
       JOIN applications a ON a.job_id = s.job_id AND a.profile_id = s.profile_id
       WHERE s.profile_id = ? AND a.status = 'drafted' AND s.state IN (${NEEDS_YOU.map(() => "?").join(",")})
       ORDER BY s.updated_at DESC`,
    )
    .all(profileId, ...NEEDS_YOU) as Record<string, unknown>[];
  return rows.map((r) => ({ ...toSession(r), title: String(r.title), company: String(r.company) }));
}

export function sessionShot(profileId: number, jobId: number): Buffer | null {
  const r = getDb().prepare("SELECT shot FROM send_sessions WHERE profile_id = ? AND job_id = ?").get(profileId, jobId) as { shot: Uint8Array | null } | undefined;
  return r?.shot ? Buffer.from(r.shot) : null;
}

/** On restart no window survives: anything still "active" was closed with the server. */
export function closeStaleSessions(alive: (key: string) => boolean) {
  const rows = getDb().prepare("SELECT profile_id, job_id, state FROM send_sessions WHERE active = 1").all() as { profile_id: number; job_id: number; state: string }[];
  for (const r of rows) {
    if (alive(`${r.profile_id}:${r.job_id}`)) continue;
    if (r.state === "sent") continue;
    updateSession(r.profile_id, r.job_id, { state: "closed", message: "The browser window was closed before the application was sent.", active: false });
  }
}
