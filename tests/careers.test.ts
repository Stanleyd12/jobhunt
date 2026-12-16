import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.JOBHUNT_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-test-")), "t.db");
const exe = [process.env.JOBHUNT_TEST_BROWSER, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));

// Claude picks job links out of whatever links the page shows.
vi.mock("@/lib/claude", () => ({
  MODEL: "test",
  hasApiKey: () => true,
  structured: vi.fn(async (_s: unknown, opts: { content: string }) => {
    const lines = opts.content.split("\n");
    const jobs = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => /\/jobs\/\d+/.test(l))
      .map(({ l, i }) => ({ link: i, title: l.replace(/^\[L\d+\] /, "").split(" -> ")[0], location: "" }));
    return { jobs, more_jobs_link: -1 };
  }),
}));

// Imported after JOBHUNT_DB is set, so the test never touches the real database.
const { careersKind, parseOracle, parseWorkday, workdayPosted } = await import("@/lib/sources/careers");

describe("careers site APIs", () => {
  it("knows Workday, Oracle and plain pages apart", () => {
    expect(careersKind("https://jpmc.wd5.myworkdayjobs.com/en-US/External")?.kind).toBe("workday");
    expect(careersKind("https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001")?.kind).toBe("oracle");
    expect(careersKind("https://careers.spotify.com/jobs")?.kind).toBe("page");
    expect(careersKind("not a url")).toBeNull();
  });

  it("reads Workday search results", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    const jobs = parseWorkday(
      "https://acme.wd5.myworkdayjobs.com/en-US/Careers",
      "Acme",
      { jobPostings: [{ title: "Python Developer", externalPath: "/job/New-York-NY/Python-Developer_R123", locationsText: "New York, NY", postedOn: "Posted 3 Days Ago" }] },
      now,
    );
    expect(jobs[0]).toMatchObject({
      ats: "workday", board: "acme/Careers", jobId: "R123", company: "Acme", location: "New York, NY",
      applyUrl: "https://acme.wd5.myworkdayjobs.com/Careers/job/New-York-NY/Python-Developer_R123",
    });
    expect(jobs[0].postedAt).toBe("2026-12-13T12:00:00.000Z");
    expect(workdayPosted("Posted Today", now)).toBe("2026-12-16T12:00:00.000Z");
    expect(workdayPosted("Posted 30+ Days Ago", now)).toBe("2026-11-16T12:00:00.000Z");
  });

  it("reads Oracle search results", () => {
    const jobs = parseOracle("https://bank.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001", "Bank", {
      items: [{ requisitionList: [{ Id: "210", Title: "Software Engineer III - Python", PostedDate: "2026-12-14", PrimaryLocation: "Tampa, FL" }] }],
    });
    expect(jobs[0]).toMatchObject({
      ats: "oracle", jobId: "210", location: "Tampa, FL",
      applyUrl: "https://bank.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210",
    });
  });
});

describe.skipIf(!exe)("a company's own careers page", () => {
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.setHeader("Content-Type", "text/html");
      const u = new URL(req.url ?? "/", "http://x");
      if (u.pathname === "/careers") {
        // A search box that filters the list, like most careers pages.
        return res.end(`<!doctype html><html><body><a href="/about">About us</a><a href="/benefits">Benefits</a>
          <form action="/careers/search"><input type="search" name="q"></form>
          <a href="/jobs/1">Office Manager</a><a href="/jobs/2">Python Engineer, Audio</a></body></html>`);
      }
      if (u.pathname === "/careers/search") {
        return res.end(`<!doctype html><html><body><a href="/jobs/2">Python Engineer, Audio</a><a href="/jobs/3">Senior Python Developer</a></body></html>`);
      }
      if (u.pathname === "/greenhouse-careers") {
        return res.end(`<!doctype html><html><body><a href="https://job-boards.greenhouse.io/acme/jobs/55">See open roles</a></body></html>`);
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.JOBHUNT_BROWSER_PATH = exe;
  });
  afterAll(() => server?.close());

  it("searches the page for the role and keeps the job links", async () => {
    const { careersJobs, rememberedCareers } = await import("@/lib/sources/careers");
    const r = await careersJobs("Soundly", `${base}/careers`, ["Python"]);
    expect(r?.jobs.map((j) => [j.title, j.applyUrl])).toEqual([
      ["Python Engineer, Audio", `${base}/jobs/2`],
      ["Senior Python Developer", `${base}/jobs/3`],
    ]);
    expect(r?.jobs[0]).toMatchObject({ ats: "external", company: "Soundly" });
    expect(rememberedCareers("Soundly")).toEqual({ kind: "page", url: `${base}/careers` });
  }, 30000);

  it("notices when the careers page is really a job board we read directly", async () => {
    const { careersJobs } = await import("@/lib/sources/careers");
    const r = await careersJobs("Acme", `${base}/greenhouse-careers`, ["Python"]);
    expect(r?.board).toBe("https://job-boards.greenhouse.io/acme/jobs/55");
  }, 30000);
});
