import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/claude", () => ({ MODEL: "test", hasApiKey: () => true, structured: vi.fn() }));

describe("email codes", () => {
  it("finds the code in the usual wordings", async () => {
    const { extractCode } = await import("@/lib/email");
    expect(extractCode("Security code\n\nCopy and paste this code into the security code field on your application: Xk7Pq2Lm")).toBe("Xk7Pq2Lm");
    expect(extractCode("Your verification code is 482913. It expires in 10 minutes.")).toBe("482913");
    expect(extractCode("Hi Sam,\nUse 771204 to verify your email address.\nThanks")).toBe("771204");
    expect(extractCode("Thanks for applying to Splice! We'll be in touch.")).toBeNull();
  });

  it("isn't connected without credentials", async () => {
    const { emailAccount, waitForEmailCode } = await import("@/lib/email");
    expect(emailAccount()).toBeNull();
    expect(await waitForEmailCode({ since: new Date(), hints: ["Splice"] })).toBeNull();
  });
});
