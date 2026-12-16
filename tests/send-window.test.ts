import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SendState } from "@/lib/apply/session";
import type { DraftAnswer } from "@/lib/apply/draft";

const exe = [process.env.JOBHUNT_TEST_BROWSER, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));

// A tiny job site: a form, then (depending on the email) a code step, an error, or a thank-you page.
const FORM = `<form method="post" action="/submit"><label for="email">Email</label><input id="email" name="email" required>
<label for="name">Name</label><input id="name" name="name"><label for="phone">Phone</label><input id="phone" name="phone">
<button type="submit">Submit application</button></form>`;
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const form = new URLSearchParams(data);
      res.setHeader("Content-Type", "text/html");
      if (req.url === "/apply") return res.end(page(FORM));
      if (req.url === "/submit") {
        const email = form.get("email") ?? "";
        if (email.startsWith("bad")) return res.end(page(`<div role="alert">Email address is not valid</div>${FORM}`));
        if (email.startsWith("code"))
          return res.end(page(`<p>We've sent a code to your email.</p><form method="post" action="/verify"><label for="security_code">Security code</label><input id="security_code" name="code"><button type="submit">Submit</button></form>`));
        return res.end(page("<h1>Thank you for applying!</h1>"));
      }
      if (req.url === "/verify") return res.end(page(form.get("code") === "482913" ? "<h1>Thank you for applying!</h1>" : `<div role="alert">Wrong code</div>`));
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.JOBHUNT_SEND_HEADLESS = "1";
  if (exe) process.env.JOBHUNT_BROWSER_PATH = exe;
});
afterAll(() => server?.close());

const answer = (selector: string, label: string, value: string): DraftAnswer => ({
  field: { selector, label, type: "text", required: true },
  value,
  values: [],
  source: "profile",
  note: "",
});

async function run(email: string, findCode?: () => Promise<string | null>) {
  const { sendApplication } = await import("@/lib/apply/submit");
  const states: { state: SendState; message: string; details?: string[] }[] = [];
  const sent = vi.fn();
  const outcome = await sendApplication({
    key: `t:${email}`,
    url: `${base}/apply`,
    answers: [answer("#email", "Email", email), answer("#name", "Name", "Sam")],
    resume: null,
    autoSubmit: true,
    hooks: { onState: (u) => states.push(u), onSent: sent, findCode },
  });
  return { outcome, states, sent };
}

describe.skipIf(!exe)("the Send window", () => {
  it("reports a confirmed send", async () => {
    const { outcome, sent } = await run("ok@example.com");
    expect(outcome.status).toBe("sent");
    expect(sent).toHaveBeenCalledOnce();
  }, 60000);

  it("reports what the site says needs fixing", async () => {
    const { outcome, states } = await run("bad@example.com");
    expect(outcome.status).toBe("needs_you");
    expect(states.find((s) => s.state === "errors")?.details).toContain("Email address is not valid");
    const { openWindows } = await import("@/lib/apply/submit");
    await openWindows.get("t:bad@example.com")?.close();
    await vi.waitFor(() => expect(states.at(-1)?.state).toBe("closed"));
  }, 60000);

  it("finds the emailed code, enters it and sees the confirmation", async () => {
    const findCode = vi.fn(async () => "482913");
    const { states, sent } = await run("code@example.com", findCode);
    await vi.waitFor(() => expect(sent).toHaveBeenCalled(), { timeout: 20000 });
    expect(findCode).toHaveBeenCalledOnce();
    expect(states.map((s) => s.state)).toEqual(expect.arrayContaining(["code", "checking", "sent"]));
  }, 60000);
});
