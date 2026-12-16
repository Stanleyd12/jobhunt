import { describe, expect, it } from "vitest";
import { ageDays, ageLabel, parsePay, shortPlace, workplaceOf } from "@/lib/jobfacts";

describe("job facts", () => {
  it("reads pay in the usual shapes", () => {
    expect(parsePay("$140,000—$180,000 USD")).toMatchObject({ min: 140000, max: 180000, label: "$140K–$180K" });
    expect(parsePay("Salary: $120K - $150K")).toMatchObject({ min: 120000, max: 150000 });
    expect(parsePay(null, "The base pay for this role is $135,000 per year.")).toMatchObject({ min: 135000, label: "$135K" });
    expect(parsePay("$55 - $70 per hour")).toMatchObject({ hourly: true, label: "$55/hr–$70/hr" });
    expect(parsePay("We raised $40M in our Series B. Pay is competitive.")).toBeNull();
    expect(parsePay("401k match up to $5,000")).toBeNull();
  });

  it("tells remote, hybrid and on-site apart", () => {
    expect(workplaceOf({ remote: true, location: "Remote - US", title: "Engineer" })).toBe("remote");
    expect(workplaceOf({ remote: null, location: "New York, NY (Hybrid)", title: "Engineer" })).toBe("hybrid");
    expect(workplaceOf({ remote: false, location: "Miami, FL", title: "Engineer", description: "3 days a week in office, hybrid." })).toBe("hybrid");
    expect(workplaceOf({ remote: false, location: "Tampa, FL", title: "Engineer" })).toBe("onsite");
  });

  it("knows how old a posting is", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    expect(ageDays("2026-12-13", null, now)).toBeCloseTo(3.5);
    expect(ageDays(null, "2026-12-16 06:00:00", now)).toBeCloseTo(0.25);
    expect(ageLabel(0.3)).toBe("Posted today");
    expect(ageLabel(20)).toBe("Posted 2 weeks ago");
  });

  it("shortens places", () => {
    expect(shortPlace("Miami, FL, United States")).toBe("Miami, FL");
  });
});
