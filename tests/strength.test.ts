import { describe, expect, it } from "vitest";
import { matchStrength } from "@/lib/strength";

describe("matchStrength", () => {
  const now = Date.parse("2026-12-16T00:00:00Z");
  it("maps fit to plain words", () => {
    expect(matchStrength(82, 0, null, now)).toBe("high");
    expect(matchStrength(60, 0, null, now)).toBe("medium");
    expect(matchStrength(40, 0, null, now)).toBe("low");
    expect(matchStrength(null, 0, null, now)).toBeNull();
  });
  it("drops for deal breakers and old postings", () => {
    expect(matchStrength(90, 1, null, now)).toBe("low");
    expect(matchStrength(90, 0, "2026-11-01", now)).toBe("medium");
    expect(matchStrength(90, 0, "2026-12-10", now)).toBe("high");
  });
});
