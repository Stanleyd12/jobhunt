import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, Page } from "playwright-core";
import { launchBrowser, newContext } from "./browser";
import type { DraftAnswer } from "./draft";

export type SendOutcome =
  | { status: "sent"; message: string; confirmationUrl: string }
  | { status: "needs_you"; message: string }
  | { status: "error"; message: string };

/** Windows we left open for the user to finish (CAPTCHA, odd field). Closed after a while. */
const openWindows = new Set<Browser>();

const pause = (min: number, max: number) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

const norm = (s: string) => s.replace(/\s+/g, " ").replace(/\s*\*\s*$/, "").trim().toLowerCase();

async function optionLabels(page: Page, group: string) {
  return page.locator(`input[name="${group.replace(/"/g, '\\"')}"]`).evaluateAll((els) =>
    els.map((el) => {
      const input = el as HTMLInputElement;
      const l = input.labels?.[0]?.textContent ?? input.closest("label")?.textContent ?? input.parentElement?.textContent ?? input.value;
      return (l ?? "").replace(/\s+/g, " ").trim();
    }),
  );
}

export async function fillForm(page: Page, answers: DraftAnswer[], resumePath: string | null): Promise<string[]> {
  const problems: string[] = [];
  for (const a of answers) {
    const f = a.field;
    const el = page.locator(f.selector).first();
    try {
      if (f.type === "file") {
        if (a.source === "resume" && resumePath) await el.setInputFiles(resumePath);
        continue;
      }
      if (f.type === "radio" || (f.type === "checkbox" && f.group)) {
        const wanted = f.type === "radio" ? [a.value] : a.values;
        if (!wanted.filter(Boolean).length) continue;
        const labels = await optionLabels(page, f.group!);
        const inputs = page.locator(`input[name="${f.group!.replace(/"/g, '\\"')}"]`);
        for (const w of wanted) {
          const i = labels.findIndex((l) => norm(l) === norm(w));
          if (i >= 0) await inputs.nth(i).check({ force: true });
          else problems.push(`${f.label}: couldn't find "${w}"`);
        }
        continue;
      }
      if (f.type === "checkbox") {
        if (/^(yes|true|checked|agree|i agree)/i.test(a.value)) await el.check({ force: true });
        continue;
      }
      if (!a.value) continue;
      if (f.type === "select") {
        await el.selectOption({ label: a.value });
      } else if (f.type === "combobox") {
        await el.click();
        await el.fill(a.value);
        const opt = page.getByRole("option", { name: a.value, exact: true });
        if (await opt.first().isVisible({ timeout: 3000 }).catch(() => false)) await opt.first().click();
        else await el.press("Enter");
      } else {
        await el.fill(a.value);
      }
      await pause(150, 450);
    } catch (e) {
      problems.push(`${f.label}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  return problems;
}

const CONFIRM_TEXT = /thank(s| you)[^.]{0,60}(appl|submi|interest)|application (has been |was )?(received|submitted|sent)|we('ve| have) received your application/i;

async function waitForConfirmation(page: Page, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (/confirm|thank|success|submitted/i.test(page.url())) return true;
    const text = await page.locator("body").innerText({ timeout: 2000 }).catch(() => "");
    if (CONFIRM_TEXT.test(text)) return true;
    await pause(800, 1200);
  }
  return false;
}

async function captchaChallengeVisible(page: Page): Promise<boolean> {
  return page
    .locator("iframe[src*='recaptcha/api2/bframe'], iframe[src*='hcaptcha.com'][title*='challenge'], iframe[src*='challenges.cloudflare.com']")
    .first()
    .isVisible()
    .catch(() => false);
}

/**
 * Opens a visible browser window, fills the form with the answers the user approved, attaches the resume,
 * and presses the form's submit button. If a CAPTCHA or an error shows up, it stops and leaves the window
 * open so the user can finish by hand. It never tries to solve a CAPTCHA.
 */
export async function sendApplication(opts: {
  url: string;
  answers: DraftAnswer[];
  resume: { name: string; bytes: Buffer } | null;
  autoSubmit: boolean;
}): Promise<SendOutcome> {
  let resumePath: string | null = null;
  if (opts.resume) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-"));
    resumePath = path.join(dir, path.basename(opts.resume.name) || "resume.pdf");
    fs.writeFileSync(resumePath, opts.resume.bytes);
  }

  const browser = await launchBrowser({ headless: false });
  const keepOpen = () => {
    openWindows.add(browser);
    setTimeout(() => {
      openWindows.delete(browser);
      browser.close().catch(() => undefined);
    }, 20 * 60 * 1000).unref?.();
  };

  try {
    const page = await (await newContext(browser)).newPage();
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
    const apply = page.getByRole("button", { name: /^apply( for this job| now)?$/i }).or(page.getByRole("link", { name: /^apply( for this job| now)?$/i }));
    if ((await page.locator("form input:visible").count()) < 3 && (await apply.first().isVisible().catch(() => false))) {
      await apply.first().click();
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
    }

    const problems = await fillForm(page, opts.answers, resumePath);
    if (problems.length) {
      keepOpen();
      return {
        status: "needs_you",
        message: `Filled what it could, but ${problems.length} field(s) need you in the open browser window: ${problems.slice(0, 3).join("; ")}. Press submit there, then mark it sent here.`,
      };
    }
    if (!opts.autoSubmit) {
      keepOpen();
      return { status: "needs_you", message: "Everything is filled in the browser window. Check it and press the site's submit button, then mark it sent here." };
    }

    await pause(1500, 3000);
    const submit = page
      .locator("form button[type='submit'], form input[type='submit']")
      .or(page.getByRole("button", { name: /submit( application)?|send application|apply/i }))
      .last();
    if (!(await submit.isVisible().catch(() => false))) {
      keepOpen();
      return { status: "needs_you", message: "Couldn't find the submit button. Everything is filled; press submit in the browser window, then mark it sent here." };
    }
    await submit.click();

    if (await waitForConfirmation(page, 20000)) {
      const url = page.url();
      await browser.close();
      return { status: "sent", message: "Sent. The site confirmed it received your application.", confirmationUrl: url };
    }
    keepOpen();
    const captcha = await captchaChallengeVisible(page);
    return {
      status: "needs_you",
      message: captcha
        ? "The site is asking for a CAPTCHA. Finish it in the browser window, then mark it sent here."
        : "Submitted, but the site didn't show a clear confirmation. Check the browser window, then mark it sent here if it went through.",
    };
  } catch (e) {
    keepOpen();
    return { status: "error", message: `Something went wrong: ${(e as Error).message.split("\n")[0]}. The browser window is left open.` };
  } finally {
    if (resumePath) setTimeout(() => fs.rmSync(path.dirname(resumePath!), { recursive: true, force: true }), 60000).unref?.();
  }
}
