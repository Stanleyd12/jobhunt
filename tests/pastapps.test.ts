import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.JOBHUNT_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-test-")), "t.db");
vi.mock("@/lib/claude", () => ({ MODEL: "test", hasApiKey: () => true, structured: vi.fn() }));

const now = Date.parse("2026-12-16T12:00:00Z");
const day = (n: number) => new Date(now - n * 86_400_000);
const mail = (id: string, daysAgo: number, subject: string) => ({
  mail: { messageId: `<${id}@x>`, from: "no-reply@greenhouse.io", fromName: "", subject, date: day(daysAgo) },
});

describe("past applications from email", () => {
  let profileId = 0;
  beforeAll(async () => {
    const { saveProfile } = await import("@/lib/profile");
    profileId = saveProfile({
      track: "Engineer", name: "T", email: "t@e.com", phone: "", location: "", links: [], headline: "", summary: "", years_experience: 3,
      skills: [], experience: [], education: [],
      targets: { roles: [], seniority: "", locations: [], remote: "any", min_salary: 0, industries_preferred: [], industries_avoid: [],
        interests: [], must_haves: [], deal_breakers: [], work_authorization: "" },
    });
  });

  it("groups emails into one application per company and role", async () => {
    const { groupApplications } = await import("@/lib/pastapps");
    const groups = groupApplications([
      { ...mail("1", 200, "Thanks for applying"), status: "applied", summary: "Got it", company: "Spotify", role: "Backend Engineer" },
      { ...mail("2", 190, "Next steps"), status: "interview", summary: "Phone screen", company: "Spotify Inc.", role: "" },
      { ...mail("3", 100, "Thanks for applying"), status: "applied", summary: "Got it", company: "Spotify", role: "Data Engineer" },
      { ...mail("4", 60, "Your application"), status: "rejected", summary: "No", company: "Peloton", role: "Python Developer" },
      { ...mail("5", 45, "Application received"), status: "applied", summary: "Got it", company: "Splice", role: "Audio Engineer" },
    ]);
    expect(groups.map((g) => [g.company, g.role, g.mails.length])).toEqual([
      ["Spotify", "Backend Engineer", 2],
      ["Spotify", "Data Engineer", 1],
      ["Peloton", "Python Developer", 1],
      ["Splice", "Audio Engineer", 1],
    ]);
  });

  it("adds them to Applied with the furthest status, and doesn't add the same email twice", async () => {
    const { groupApplications, saveApplications } = await import("@/lib/pastapps");
    const { listApplied } = await import("@/lib/applied");
    const items = [
      { ...mail("1", 200, "Thanks for applying"), status: "applied", summary: "Got it", company: "Spotify", role: "Backend Engineer" },
      { ...mail("2", 190, "Next steps"), status: "interview", summary: "Phone screen", company: "Spotify", role: "" },
      { ...mail("4", 60, "Your application"), status: "rejected", summary: "No", company: "Peloton", role: "Python Developer" },
      { ...mail("5", 45, "Application received"), status: "applied", summary: "Got it", company: "Splice", role: "Audio Engineer" },
    ];
    expect(saveApplications(profileId, groupApplications(items), now)).toEqual({ added: 3, updated: 0 });
    const rows = listApplied(profileId, "sent");
    expect(Object.fromEntries(rows.map((r) => [r.company, r.status]))).toEqual({ Spotify: "interview", Peloton: "rejected", Splice: "ghosted" });
    expect(rows.every((r) => r.fromEmail)).toBe(true);
    expect(rows.find((r) => r.company === "Spotify")?.sentAt).toBe("2026-05-30 12:00:00");
    // A second scan over the same emails changes nothing.
    expect(saveApplications(profileId, groupApplications(items), now)).toEqual({ added: 0, updated: 0 });
    expect(listApplied(profileId, "sent")).toHaveLength(3);
    // Old emails don't flood Home's "new from your email" box.
    const { emailNews } = await import("@/lib/applied");
    expect(emailNews(profileId)).toHaveLength(0);
  });
});
