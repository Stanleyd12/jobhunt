import { describe, expect, it } from "vitest";
import { companySlugs, detectAts } from "@/lib/ats/detect";
import { bestMatch, locationCompatible, sameCompany, titleSimilarity } from "@/lib/ats/resolve";
import { htmlToText } from "@/lib/ats/boards";
import type { AtsJob } from "@/lib/ats/types";

describe("detectAts", () => {
  it.each([
    ["https://boards.greenhouse.io/soundco/jobs/7001234", "greenhouse", "soundco", "7001234"],
    ["https://job-boards.greenhouse.io/soundco/jobs/7001234?gh_src=a", "greenhouse", "soundco", "7001234"],
    ["https://boards.greenhouse.io/embed/job_app?for=soundco&token=7001234", "greenhouse", "soundco", "7001234"],
    ["https://soundco.com/careers?gh_jid=7001234", "greenhouse", null, "7001234"],
    ["https://jobs.lever.co/beatlabs/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab/apply", "lever", "beatlabs", "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab"],
    ["https://jobs.ashbyhq.com/studio/11111111-2222-3333-4444-555555555555", "ashby", "studio", "11111111-2222-3333-4444-555555555555"],
    ["https://apply.workable.com/photoapp/j/ABC123DEF/", "workable", "photoapp", "ABC123DEF"],
    ["https://jobs.smartrecruiters.com/MusicCorp/743999-backend-engineer", "smartrecruiters", "MusicCorp", "743999"],
    ["https://musicco.wd5.myworkdayjobs.com/External/job/Miami-FL/Software-Engineer_R12345", "workday", "musicco", "R12345"],
    ["https://example.com/careers/123", "other", null, null],
  ])("%s", (url, ats, board, jobId) => {
    expect(detectAts(url)).toEqual({ ats, board, jobId });
  });
});

describe("companySlugs", () => {
  it("strips suffixes and makes variants", () => {
    expect(companySlugs("Beat Labs, Inc.")).toEqual(expect.arrayContaining(["beat", "beatlabs", "beat-labs"]));
    expect(companySlugs("SoundCo")[0]).toBe("soundco");
  });
  it("matches the same company written differently", () => {
    expect(sameCompany("Spotify", "Spotify AB")).toBe(true);
    expect(sameCompany("Spotify", "Sonos")).toBe(false);
  });
});

const job = (title: string, location: string | null = null): AtsJob => ({
  ats: "greenhouse",
  board: "x",
  jobId: title,
  company: "X",
  title,
  location,
  remote: null,
  salary: null,
  description: null,
  applyUrl: `https://x/${title}`,
  postedAt: null,
});

describe("title matching", () => {
  it("treats abbreviations and punctuation as equal", () => {
    expect(titleSimilarity("Sr. Software Engineer - Audio", "Senior Software Engineer, Audio")).toBe(1);
  });
  it("picks the right posting from a board", () => {
    const listing = { title: "Senior Backend Engineer", company: "X", location: "Miami, FL", externalApplyUrl: null, description: null };
    const m = bestMatch(listing, [job("Frontend Engineer"), job("Senior Backend Engineer", "Miami, FL"), job("Backend Engineer", "Miami")]);
    expect(m?.title).toBe("Senior Backend Engineer");
  });
  it("rejects weak matches and wrong cities", () => {
    const listing = { title: "Audio DSP Engineer", company: "X", location: "Miami, FL", externalApplyUrl: null, description: null };
    expect(bestMatch(listing, [job("Data Engineer")])).toBeNull();
    expect(bestMatch(listing, [job("Audio DSP Engineer", "Berlin, Germany")])).toBeNull();
  });
});

describe("locationCompatible", () => {
  it("understands city abbreviations used on job boards", () => {
    expect(locationCompatible("San Francisco, CA", "SF, NYC, SEA")).toBe(true);
    expect(locationCompatible("New York, NY", "NYC")).toBe(true);
    expect(locationCompatible("Miami, FL", "Berlin, Germany")).toBe(false);
    expect(locationCompatible("United States", "Remote - USA")).toBe(true);
  });
});

describe("htmlToText", () => {
  it("decodes Greenhouse's escaped html", () => {
    expect(htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;/ul&gt;")).toBe("Hello & welcome\nPython");
  });
});
