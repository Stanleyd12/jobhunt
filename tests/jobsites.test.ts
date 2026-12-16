import { describe, expect, it, vi } from "vitest";
import { parseJobicy, parseMuse, parseRemoteOk, parseRemotive, parseWwrRss } from "@/lib/sources/jobsites";

vi.mock("@/lib/claude", () => ({
  MODEL: "test",
  hasApiKey: () => true,
  structured: vi.fn(async () => ({
    jobs: [
      { title: "Senior Python Engineer", company: "Spotify", location: "New York, NY", salary: "", link: 0 },
      { title: "Audio Engineer", company: "Splice", location: "Remote", salary: "$140K/yr", link: 1 },
    ],
  })),
}));

describe("job site feeds", () => {
  it("reads Remotive", () => {
    const [j] = parseRemotive({
      jobs: [{ id: 7, url: "https://remotive.com/remote-jobs/7", title: "Backend Engineer", company_name: "Soundly",
        candidate_required_location: "USA", salary: "$120k - $140k", publication_date: "2026-12-14T10:00:00", description: "<p>Python</p>" }],
    });
    expect(j).toMatchObject({ site: "remotive", id: "7", company: "Soundly", location: "Remote (USA)", remote: true, salary: "$120k - $140k", description: "Python" });
    expect(j.postedAt).toMatch(/^2026-12-14/);
  });

  it("reads Jobicy, including pay", () => {
    const [j] = parseJobicy({
      jobs: [{ id: 3, url: "https://jobicy.com/jobs/3", jobTitle: "Python Developer", companyName: "Artly", jobGeo: "USA",
        pubDate: "2026-12-15 08:00:00", salaryMin: 120000, salaryMax: 150000, salaryCurrency: "USD", salaryPeriod: "yearly" }],
    });
    expect(j).toMatchObject({ title: "Python Developer", company: "Artly", salary: "$120K - $150K", remote: true });
  });

  it("skips Remote OK's legal notice", () => {
    const jobs = parseRemoteOk([
      { id: "legal" } as never,
      { id: 9, position: "Data Engineer", company: "Fitly", location: "Worldwide", salary_min: 100000, salary_max: 130000,
        date: "2026-12-10T00:00:00+00:00", url: "https://remoteok.com/remote-jobs/9" },
    ]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ company: "Fitly", salary: "$100K - $130K", location: "Remote (Worldwide)" });
  });

  it("reads The Muse with remote and city locations", () => {
    const jobs = parseMuse({
      results: [{ id: 1, name: "Software Engineer", company: { name: "Peloton" }, locations: [{ name: "Flexible / Remote" }, { name: "New York, NY" }],
        publication_date: "2026-12-12T00:00:00Z", refs: { landing_page: "https://www.themuse.com/jobs/peloton/1" } }],
    });
    expect(jobs[0]).toMatchObject({ company: "Peloton", location: "Remote; New York, NY", remote: true });
  });

  it("reads We Work Remotely's feed", () => {
    const xml = `<rss><channel><item><title>Bandcamp: Senior Rails Engineer</title><region>USA Only</region>
      <link>https://weworkremotely.com/remote-jobs/bandcamp-senior</link><pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate>
      <description>&lt;p&gt;Music&lt;/p&gt;</description></item></channel></rss>`;
    expect(parseWwrRss(xml)[0]).toMatchObject({ company: "Bandcamp", title: "Senior Rails Engineer", location: "Remote (USA Only)" });
  });
});

describe("job alert emails", () => {
  it("lists each job with its own link", async () => {
    const { jobsInAlert } = await import("@/lib/inbox");
    const jobs = await jobsInAlert({
      subject: "New jobs for Python Engineer",
      html: "",
      text: "Senior Python Engineer\nSpotify\nNew York\nView job: https://www.linkedin.com/comm/jobs/view/4012345678/?trk=x\n\nAudio Engineer\nSplice\nhttps://job-boards.greenhouse.io/splice/jobs/55",
    });
    expect(jobs).toEqual([
      { title: "Senior Python Engineer", company: "Spotify", location: "New York, NY", salary: "", url: "https://www.linkedin.com/comm/jobs/view/4012345678/?trk=x" },
      { title: "Audio Engineer", company: "Splice", location: "Remote", salary: "$140K/yr", url: "https://job-boards.greenhouse.io/splice/jobs/55" },
    ]);
  });
});
