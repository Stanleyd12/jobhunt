import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.JOBHUNT_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-test-")), "t.db");
vi.mock("@/lib/claude", () => ({ MODEL: "test", hasApiKey: () => true, structured: vi.fn() }));

// Reading a real form needs a browser and Claude; here it just saves a draft, or fails for one company.
vi.mock("@/lib/apply/index", () => ({
  prepareApplication: vi.fn(async (jobId: number, profileId: number) => {
    const { getDb } = await import("@/lib/db");
    const job = getDb().prepare("SELECT company FROM jobs WHERE id = ?").get(jobId) as { company: string };
    if (job.company === "Broken") throw new Error("Their page didn't load\nstack…");
    getDb().prepare("UPDATE applications SET draft = ? WHERE profile_id = ? AND job_id = ?").run(JSON.stringify({ answers: [] }), profileId, jobId);
  }),
}));

describe("drafts started from the Jobs page", () => {
  let profileId = 0;
  const ids: Record<string, number> = {};
  beforeAll(async () => {
    const { saveProfile } = await import("@/lib/profile");
    profileId = saveProfile({
      track: "Engineer", name: "T", email: "t@e.com", phone: "", location: "", links: [], headline: "", summary: "", years_experience: 3,
      skills: [], experience: [], education: [],
      targets: { roles: [], seniority: "", locations: [], remote: "any", min_salary: 0, industries_preferred: [], industries_avoid: [],
        interests: [], must_haves: [], deal_breakers: [], work_authorization: "" },
    });
    const { getDb } = await import("@/lib/db");
    for (const [company, ats] of [["Splice", "greenhouse"], ["Soundly", "lever"], ["Broken", "ashby"], ["Big Label", "workday"]]) {
      ids[company] = Number(
        getDb().prepare("INSERT INTO jobs (ats, company, title, apply_url) VALUES (?, ?, 'Engineer', ?)").run(ats, company, `https://x/${company}`).lastInsertRowid,
      );
    }
  });

  it("writes each draft in the background, one at a time, and saves the rest for later", async () => {
    const { queueDraft, isDrafting } = await import("@/lib/apply/queue");
    expect(queueDraft(profileId, ids.Splice)).toBe("queued");
    expect(queueDraft(profileId, ids.Soundly)).toBe("queued");
    expect(queueDraft(profileId, ids.Broken)).toBe("queued");
    expect(queueDraft(profileId, ids["Big Label"])).toBe("saved"); // Workday: applied to on their site
    expect(queueDraft(profileId, ids.Splice)).toBe("exists");
    await vi.waitFor(() => expect(isDrafting()).toBe(false));

    const { listApplied } = await import("@/lib/applied");
    const drafts = Object.fromEntries(listApplied(profileId, "drafts").map((d) => [d.company, d]));
    expect(drafts.Splice).toMatchObject({ status: "drafted", hasDraft: true, draftState: null });
    expect(drafts.Soundly).toMatchObject({ hasDraft: true, draftState: null });
    expect(drafts.Broken).toMatchObject({ hasDraft: false, draftState: "failed", draftError: "Their page didn't load" });
    expect(drafts["Big Label"]).toMatchObject({ hasDraft: false, draftState: null, fillable: false });
    // None of them count as applications.
    expect(listApplied(profileId, "sent")).toHaveLength(0);
  });

  it("tries a failed draft again when started again", async () => {
    const { queueDraft, isDrafting } = await import("@/lib/apply/queue");
    expect(queueDraft(profileId, ids.Broken)).toBe("queued");
    await vi.waitFor(() => expect(isDrafting()).toBe(false));
    const { listApplied } = await import("@/lib/applied");
    expect(listApplied(profileId, "drafts").find((d) => d.company === "Broken")?.draftState).toBe("failed");
  });
});
