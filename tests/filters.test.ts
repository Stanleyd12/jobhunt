import { describe, expect, it } from "vitest";
import { applyFilter, DEFAULT_FILTER, hiddenBy, type FeedJob } from "@/lib/store";
import { gmailQuery } from "@/lib/email";

const job = (over: Partial<FeedJob>): FeedJob => ({
  id: 1, company: "A", title: "Engineer", location: null, remote: null, salary: null, ats: "greenhouse", applyUrl: "u", postedAt: null,
  linkedinUrl: null, score: 70, summary: null, reasons: [], gaps: [], dealbreakers: [], applicationStatus: null, draftState: null, pay: null,
  workplace: "unknown", age: 1, foundVia: null, foundAt: null, isNew: false, outdated: false, ...over,
});

describe("Jobs filters", () => {
  const jobs = [
    job({ id: 1, workplace: "remote", age: 2 }),
    job({ id: 2, workplace: "remote", age: 20 }),
    job({ id: 3, workplace: "remote", age: 25 }),
    job({ id: 4, workplace: "onsite", age: 1 }),
    job({ id: 5, workplace: "onsite", age: 30 }),
  ];

  it("says how many jobs each filter hides on its own", () => {
    const f = { ...DEFAULT_FILTER, where: "remote" as const };
    expect(applyFilter(jobs, f).map((j) => j.id)).toEqual([1]);
    // Two remote jobs are only hidden by age; one recent job is only hidden by not being remote.
    expect(hiddenBy(jobs, f)).toEqual([
      { key: "days", count: 2 },
      { key: "where", count: 1 },
    ]);
  });

  it("can show only the newest search's jobs", () => {
    const f = { ...DEFAULT_FILTER, days: 0, newOnly: true };
    expect(applyFilter([job({ id: 1, isNew: true }), job({ id: 2 })], f).map((j) => j.id)).toEqual([1]);
  });
});

describe("Gmail search", () => {
  it("skips spam, trash and sent mail, but reads job sites in any tab", () => {
    const q = gmailQuery(14);
    expect(q).toMatch(/^newer_than:14d -in:spam -in:trash -in:sent/);
    expect(q).toContain("(in:inbox -category:promotions -category:social)");
    expect(q).toContain("linkedin.com OR indeed.com");
  });
});
