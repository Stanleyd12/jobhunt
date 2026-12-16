import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectApplyType,
  extractExternalApplyUrl,
  linkedInJobIdFromUrl,
  parseAlertEmail,
  parsePostingHtml,
  parseSearchHtml,
  searchUrl,
} from "@/lib/sources/linkedin";

const fx = (f: string) => fs.readFileSync(path.join(__dirname, "fixtures", f), "utf8");

describe("LinkedIn search results", () => {
  it("reads job cards", () => {
    const cards = parseSearchHtml(fx("linkedin-search.html"));
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({
      jobId: "4101234567",
      title: "Audio Software Engineer",
      company: "SoundCo",
      location: "Miami, FL",
      postedAt: "2026-12-15",
      url: "https://www.linkedin.com/jobs/view/4101234567",
    });
    expect(cards[1].company).toBe("Beat Labs, Inc.");
  });

  it("builds a past-24h search url", () => {
    const u = new URL(searchUrl({ keywords: "audio engineer", location: "Tampa, Florida", workplace: "hybrid" }, 10));
    expect(u.searchParams.get("f_TPR")).toBe("r86400");
    expect(u.searchParams.get("f_WT")).toBe("3");
    expect(u.searchParams.get("start")).toBe("10");
  });
});

describe("LinkedIn posting", () => {
  it("reads details and the company apply link", () => {
    const p = parsePostingHtml("4101234567", fx("linkedin-posting.html"));
    expect(p.title).toBe("Audio Software Engineer");
    expect(p.company).toBe("SoundCo");
    expect(p.location).toBe("Miami, FL");
    expect(p.description).toContain("real-time audio");
    expect(p.criteria["Seniority level"]).toBe("Mid-Senior level");
    expect(p.externalApplyUrl).toBe("https://job-boards.greenhouse.io/soundco/jobs/7001234?gh_src=abc");
  });

  it("returns null for Easy Apply-only postings", () => {
    expect(extractExternalApplyUrl("<div>no apply link</div>")).toBeNull();
  });

  it("tells company-site listings from Easy Apply without the link", () => {
    // Shape of LinkedIn's logged-out page in Dec 2026: the offsite target is hidden behind sign-in.
    const offsite = `<button class="sign-up-modal__outlet top-card-layout__cta" data-modal="job-details-topcard-apply-modal"> Apply <icon data-svg-class-name="apply-button__offsite-apply-icon-svg"></icon></button><div class="contextual-sign-in-modal" data-impression-id="public_jobs_apply-link-offsite_contextual-sign-in-modal">`;
    expect(detectApplyType(offsite)).toBe("offsite");
    expect(detectApplyType(`<div data-impression-id="public_jobs_apply-link-onsite_contextual-sign-in-modal">Easy Apply</div>`)).toBe("easy_apply");
    expect(parsePostingHtml("1", fx("linkedin-posting.html")).applyType).toBe("offsite");
  });
});

describe("alert emails", () => {
  it("finds job ids in quoted-printable html", () => {
    const eml = `Content-Type: text/html
<a href=3D"https://www.linkedin.com/comm/jobs/view/4101234567/?trackingId=3Dabc">Audio</a>
<a href=3D"https://www.linkedin.com/comm/jobs/view/41076=
54321/?refId=3Dx">Python</a>
<a href="https://www.linkedin.com/comm/jobs/view/4101234567/">dupe</a>`;
    expect(parseAlertEmail(eml)).toEqual(["4101234567", "4107654321"]);
  });

  it("reads pasted job links", () => {
    expect(linkedInJobIdFromUrl("https://www.linkedin.com/jobs/view/audio-engineer-at-x-4101234567?trk=1")).toBe("4101234567");
    expect(linkedInJobIdFromUrl("https://www.linkedin.com/jobs/search/?currentJobId=4101234567")).toBe("4101234567");
    expect(linkedInJobIdFromUrl("https://jobs.lever.co/x/abc")).toBeNull();
  });
});
