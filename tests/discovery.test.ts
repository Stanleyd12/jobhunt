import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

// A throwaway database for this test file.
process.env.JOBHUNT_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-test-")), "t.db");

// Claude is replaced by canned answers keyed on what's being asked.
vi.mock("@/lib/claude", () => ({
  MODEL: "test",
  hasApiKey: () => true,
  structured: vi.fn(async (_schema: unknown, opts: { system: string; content: unknown }) => {
    if (opts.system.startsWith("You plan LinkedIn")) {
      return { searches: [
        { keywords: "Audio Software Engineer", location: "Miami, Florida", workplace: "hybrid" },
        { keywords: "Python Engineer music", location: "United States", workplace: "remote" },
      ] };
    }
    if (opts.system.startsWith("You suggest companies")) {
      return { companies: [
        { name: "Splice", why: "music tech", ats: "unknown", board: "" },
        { name: "Nowhere Studio", why: "art", ats: "unknown", board: "" },
      ] };
    }
    if (opts.system.startsWith("You do a quick first pass")) {
      const text = String(opts.content);
      // keep everything except the bank
      const keep = [...text.matchAll(/^(\d+)\. (.*)$/gm)].filter((m) => !/Bank/.test(m[2])).map((m) => Number(m[1]));
      return { keep };
    }
    if (opts.system.startsWith("You screen job postings")) {
      return { score: 82, summary: "Good fit", reasons: ["Python"], gaps: [], dealbreakers: [] };
    }
    throw new Error("unexpected Claude call");
  }),
}));

// LinkedIn and the ATS boards are replaced with fixed data.
vi.mock("@/lib/sources/linkedin", async (orig) => {
  const real = await orig<typeof import("@/lib/sources/linkedin")>();
  const cards = {
    "Audio Software Engineer": [
      { jobId: "1001", title: "Audio Software Engineer", company: "SoundCo", location: "Miami, FL", postedAt: null, url: "u1" },
      { jobId: "1002", title: "Software Engineer", company: "Big Bank", location: "Miami, FL", postedAt: null, url: "u2" },
    ],
    "Python Engineer music": [
      { jobId: "1001", title: "Audio Software Engineer", company: "SoundCo", location: "Miami, FL", postedAt: null, url: "u1" },
      { jobId: "1003", title: "Backend Engineer", company: "EasyApplyCo", location: "Remote", postedAt: null, url: "u3" },
      { jobId: "1004", title: "Platform Engineer", company: "MusicBiz", location: "New York, NY", postedAt: null, url: "u4" },
    ],
  } as Record<string, import("@/lib/sources/linkedin").LinkedInCard[]>;
  return {
    ...real,
    runSearch: vi.fn(async (s: { keywords: string }) => cards[s.keywords] ?? []),
    fetchPosting: vi.fn(async (id: string) => ({
      jobId: id,
      title: { "1001": "Audio Software Engineer", "1003": "Backend Engineer", "1004": "Platform Engineer" }[id]!,
      company: { "1001": "SoundCo", "1003": "EasyApplyCo", "1004": "MusicBiz" }[id]!,
      location: "Miami, FL",
      postedAt: null,
      url: `https://www.linkedin.com/jobs/view/${id}`,
      description: "Build audio tools in Python.",
      externalApplyUrl: id === "1001" ? "https://jobs.lever.co/soundco/abc" : null,
      applyType: id === "1003" ? "easy_apply" : "offsite",
      criteria: {},
    })),
  };
});
vi.mock("@/lib/ats/boards", async (orig) => {
  const real = await orig<typeof import("@/lib/ats/boards")>();
  return {
    ...real,
    fetchBoard: vi.fn(async (ats: string, board: string) =>
      ats === "greenhouse" && board === "splice"
        ? [
            { ats: "greenhouse", board: "splice", jobId: "11", company: "splice", title: "Audio Plugin Engineer", location: "Remote",
              remote: true, salary: null, description: "C++ and Python audio plugins", applyUrl: "https://job-boards.greenhouse.io/splice/jobs/11", postedAt: null },
            { ats: "greenhouse", board: "splice", jobId: "12", company: "splice", title: "Bank Reconciliation Analyst", location: "NYC",
              remote: false, salary: null, description: "Finance", applyUrl: "https://job-boards.greenhouse.io/splice/jobs/12", postedAt: null },
          ]
        : null,
    ),
    fetchAtsJob: vi.fn(async () => ({
      ats: "lever", board: "soundco", jobId: "abc", company: "soundco", title: "Audio Software Engineer",
      location: "Miami, FL", remote: false, salary: null, description: "Lever description", applyUrl: "https://jobs.lever.co/soundco/abc", postedAt: null,
    })),
  };
});

describe("discovery from a resume alone", () => {
  beforeAll(async () => {
    const { saveProfile } = await import("@/lib/profile");
    saveProfile({
      track: "Engineer, music tech",
      name: "T", email: "t@e.com", phone: "", location: "Tampa", links: [], headline: "Engineer", summary: "", years_experience: 3,
      skills: ["Python"], experience: [], education: [],
      targets: { roles: ["Software Engineer"], seniority: "", locations: ["Miami"], remote: "remote_or_hybrid", min_salary: 120000,
        industries_preferred: ["music"], industries_avoid: ["finance"], interests: [], must_haves: [], deal_breakers: [], work_authorization: "" },
    });
  });

  it("plans searches, finds, screens, resolves and scores without any setup", async () => {
    const { startDiscovery, latestRun, isRunning } = await import("@/lib/discovery");
    expect(startDiscovery("resume", { replan: true })).toBe(true);
    expect(startDiscovery("manual")).toBe(false); // one run at a time
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5000 });

    const run = latestRun()!;
    expect(run.status).toBe("done");
    expect(run.progress).toMatchObject({
      companiesTotal: 2, companiesDone: 2, fromBoards: 1,
      searchesTotal: 2, searchesDone: 2, listingsSeen: 6, opened: 3, onCompanySites: 2, viaLinkedIn: 1, easyApplyOnly: 1, scored: 3, throttled: false,
    });

    const { listSources, listFeed } = await import("@/lib/store");
    expect(listSources().filter((s) => s.auto && s.kind === "linkedin_search").map((s) => s.config.keywords)).toEqual([
      "Audio Software Engineer",
      "Python Engineer music",
    ]);
    expect(listSources().filter((s) => s.kind === "company").map((s) => s.label)).toEqual(["Splice", "Nowhere Studio"]);
    const feed = listFeed(1, 0);
    expect(feed.map((j) => [j.company, j.ats])).toEqual(
      expect.arrayContaining([["SoundCo", "lever"], ["MusicBiz", "linkedin"], ["Splice", "greenhouse"]]),
    );
    expect(feed).toHaveLength(3);
    expect(feed.find((j) => j.company === "SoundCo")).toMatchObject({ score: 82, applyUrl: "https://jobs.lever.co/soundco/abc" });
  });

  it("stops politely when LinkedIn says to slow down", async () => {
    const li = await import("@/lib/sources/linkedin");
    const { ThrottledError } = await import("@/lib/http");
    vi.mocked(li.runSearch).mockRejectedValueOnce(new ThrottledError("www.linkedin.com"));
    const { startDiscovery, latestRun, isRunning } = await import("@/lib/discovery");
    startDiscovery("manual");
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5000 });
    const run = latestRun()!;
    expect(run.status).toBe("done");
    expect(run.progress.throttled).toBe(true);
    expect(run.progress.searchesDone).toBe(1);
    expect(run.progress.step).toMatch(/slow down/);
  });

  it("doesn't reopen listings it has already seen", async () => {
    const { startDiscovery, latestRun, isRunning } = await import("@/lib/discovery");
    startDiscovery("manual");
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5000 });
    expect(latestRun()!.progress.opened).toBe(0);
    expect(latestRun()!.progress.fromBoards).toBe(0);
  });

  it("gives a second career track its own searches and scores, reusing jobs already found", async () => {
    const { createProfile, getProfile } = await import("@/lib/profile");
    const first = getProfile()!;
    const id = createProfile({ ...first.data, track: "Photographer" });
    expect(getProfile()!.id).toBe(id);
    const { startDiscovery, latestRun, isRunning } = await import("@/lib/discovery");
    startDiscovery("resume", { replan: true });
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5000 });
    expect(latestRun(id)!.status).toBe("done");
    const { listFeed, listSources } = await import("@/lib/store");
    expect(listFeed(id, 0).map((j) => j.company)).toEqual(expect.arrayContaining(["SoundCo", "Splice"]));
    // The first track keeps its own searches.
    expect(listSources(first.id).filter((s) => s.auto)).toHaveLength(4);
    expect(listSources(id).filter((s) => s.auto)).toHaveLength(4);
  });
});
