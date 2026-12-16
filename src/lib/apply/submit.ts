import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, Page } from "playwright-core";
import { launchBrowser, newContext } from "./browser";
import type { DraftAnswer } from "./draft";

import type { SendState } from "./session";

export type SendOutcome =
  | { status: "sent"; message: string; confirmationUrl: string }
  | { status: "needs_you"; message: string }
  | { status: "error"; message: string };

/** How the Send window reports back to the app while it's open. */
export interface WatchHooks {
  onState(u: { state: SendState; message: string; details?: string[]; shot?: Buffer | null; active?: boolean }): void;
  onSent(confirmationUrl: string): void;
  /** Look in the user's inbox for a one-time code sent after `since`. Null when email isn't connected. */
  findCode?: (since: Date) => Promise<string | null>;
}

/** Send windows that are still open, by "profileId:jobId". */
const g = globalThis as unknown as { __jobhuntWindows?: Map<string, Browser> };
export const openWindows: Map<string, Browser> = (g.__jobhuntWindows ??= new Map());
const WATCH_MINUTES = 30;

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

const CONFIRM_TEXT = /thank(s| you)[^.]{0,60}(appl|submi|interest)|application (has been |was )?(received|submitted|sent)|we('ve| have) received your application|successfully (applied|submitted)/i;

/** What the page in the Send window shows right now. Runs inside the page. */
export function inspectInPage(confirmSource: string) {
  const CONFIRM_RE = new RegExp(confirmSource, "i");
  const clean = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const visible = (el: Element) => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const st = getComputedStyle(el as HTMLElement);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const labelOf = (el: Element) => {
    const id = el.id;
    const l = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    return clean(l?.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || "");
  };
  const body = clean(document.body?.innerText).slice(0, 20000);

  const errors = new Set<string>();
  for (const el of Array.from(
    document.querySelectorAll("[role='alert'], .error, .errors, .field-error, .invalid-feedback, .error-message, [class*='error-text'], [class*='errorMessage'], [id*='error']"),
  )) {
    const t = clean(el.textContent);
    if (t && t.length < 220 && visible(el)) errors.add(t);
  }
  for (const el of Array.from(document.querySelectorAll("[aria-invalid='true']"))) {
    if (visible(el)) errors.add(`${labelOf(el) || "A field"} needs fixing`);
  }

  let codeSelector: string | null = null;
  for (const el of Array.from(document.querySelectorAll("input"))) {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (!["text", "tel", "number", ""].includes(type) || !visible(el) || (el as HTMLInputElement).value) continue;
    const words = `${labelOf(el)} ${el.id} ${el.getAttribute("name") ?? ""} ${el.getAttribute("autocomplete") ?? ""}`.toLowerCase();
    if (/zip|postal|country|area code|promo|referral|coupon/.test(words)) continue;
    if (/one-time-code|verification|security code|\bcode\b|\botp\b|passcode/.test(words)) {
      codeSelector = el.id ? `#${CSS.escape(el.id)}` : el.getAttribute("name") ? `input[name="${el.getAttribute("name")}"]` : null;
      if (codeSelector) break;
    }
  }

  const emptyRequired = Array.from(document.querySelectorAll("input[required], textarea[required], select[required], [aria-required='true']"))
    .filter((el) => visible(el) && !(el as HTMLInputElement).value)
    .map(labelOf)
    .filter(Boolean)
    .slice(0, 8);

  return {
    url: location.href,
    confirmed: CONFIRM_RE.test(body) || /\/(confirmation|thank[-_]?you|success|submitted)\b/i.test(location.pathname),
    errors: [...errors].slice(0, 8),
    codeSelector,
    asksForCode: !!codeSelector || /(enter|type) (the|your)? ?(verification |security |one[- ]time )?code|we('ve| have)? sent (a|you a) code/i.test(body),
    password: !!Array.from(document.querySelectorAll("input[type='password']")).find(visible),
    emptyRequired,
    hasForm: document.querySelectorAll("form input:not([type='hidden']), form textarea").length > 2,
  };
}

async function inspect(page: Page) {
  const r = await page.evaluate(inspectInPage, CONFIRM_TEXT.source);
  const captcha = await page
    .locator("iframe[src*='recaptcha/api2/bframe'], iframe[src*='hcaptcha.com'][title*='challenge'], iframe[src*='challenges.cloudflare.com']")
    .first()
    .isVisible()
    .catch(() => false);
  return { ...r, captcha };
}

type Verdict = { state: SendState; message: string; details: string[] };

function judge(r: Awaited<ReturnType<typeof inspect>>, submitted: boolean, sinceSubmitMs: number): Verdict {
  if (r.confirmed) return { state: "sent", message: "Sent. The site confirmed it got your application.", details: [] };
  if (r.captcha) return { state: "captcha", message: "The site wants a CAPTCHA. Solve it in the window and press submit.", details: [] };
  if (r.asksForCode) return { state: "code", message: "The site sent a code to your email and wants it entered.", details: [] };
  if (r.errors.length) return { state: "errors", message: "The site says something needs fixing. Fix it in the window and press submit.", details: r.errors };
  if (r.password) return { state: "needs_more", message: "The site wants you to sign in or create an account to finish.", details: [] };
  if (!submitted) return { state: "waiting", message: "Everything is filled in. Check it in the window and press the site's submit button.", details: [] };
  if (sinceSubmitMs < 25_000) return { state: "checking", message: "Submitted. Waiting for the site to confirm.", details: [] };
  if (r.emptyRequired.length) return { state: "needs_more", message: "The site is asking for more before it will accept the application.", details: r.emptyRequired.map((l) => `Empty: ${l}`) };
  return {
    state: "needs_more",
    message: r.hasForm
      ? "Submitted, but the site hasn't confirmed and the form is still showing. Look at the window."
      : "Submitted, but the site didn't show a clear confirmation. Look at the window; if it went through, mark it sent.",
    details: [],
  };
}

async function shot(page: Page): Promise<Buffer | null> {
  return page.screenshot({ type: "jpeg", quality: 55 }).catch(() => null);
}

async function clickSubmit(page: Page): Promise<boolean> {
  const submit = page
    .locator("form button[type='submit'], form input[type='submit']")
    .or(page.getByRole("button", { name: /submit( application)?|send application|apply/i }))
    .last();
  if (!(await submit.isVisible().catch(() => false))) return false;
  await submit.click();
  return true;
}

/**
 * Opens a visible browser window, fills the form with the answers the user approved, attaches the resume,
 * presses submit, and then keeps watching the window (up to 30 minutes) and reports what it sees:
 * confirmation, errors the site shows, a CAPTCHA, an emailed code (entered for you when your email is
 * connected), a sign-in wall, or the window being closed before it was sent. It never solves CAPTCHAs.
 */
export async function sendApplication(opts: {
  key: string;
  url: string;
  answers: DraftAnswer[];
  resume: { name: string; bytes: Buffer } | null;
  autoSubmit: boolean;
  hooks: WatchHooks;
}): Promise<SendOutcome> {
  const { hooks } = opts;
  let resumePath: string | null = null;
  if (opts.resume) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-"));
    resumePath = path.join(dir, path.basename(opts.resume.name) || "resume.pdf");
    fs.writeFileSync(resumePath, opts.resume.bytes);
  }

  const old = openWindows.get(opts.key);
  if (old) await old.close().catch(() => undefined);
  // Visible by default so you can step in; headless only for automated tests.
  const browser = await launchBrowser({ headless: process.env.JOBHUNT_SEND_HEADLESS === "1" });
  openWindows.set(opts.key, browser);
  let finished = false;
  browser.on("disconnected", () => {
    openWindows.delete(opts.key);
    if (!finished) {
      finished = true;
      hooks.onState({ state: "closed", message: "The browser window was closed before the site confirmed the application.", active: false });
    }
  });

  try {
    const page = await (await newContext(browser)).newPage();
    hooks.onState({ state: "filling", message: "Opening the form and filling it in" });
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
    const apply = page.getByRole("button", { name: /^apply( for this job| now)?$/i }).or(page.getByRole("link", { name: /^apply( for this job| now)?$/i }));
    if ((await page.locator("form input:visible").count()) < 3 && (await apply.first().isVisible().catch(() => false))) {
      await apply.first().click();
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
    }

    const problems = await fillForm(page, opts.answers, resumePath);
    let submitted = false;
    let submittedAt = Date.now();
    if (problems.length) {
      hooks.onState({
        state: "errors",
        message: "Some answers didn't go in. Fix them in the window and press submit.",
        details: problems,
        shot: await shot(page),
      });
    } else if (opts.autoSubmit) {
      await pause(1500, 3000);
      submitted = await clickSubmit(page);
      submittedAt = Date.now();
      if (!submitted) {
        hooks.onState({ state: "waiting", message: "Couldn't find the submit button. Everything is filled; press submit in the window.", shot: await shot(page) });
      }
    }

    // Watch the window. The first verdict (or 25 seconds) is returned to the caller; watching goes on after that.
    let last = "";
    let codeTried = false;
    let first: ((o: SendOutcome) => void) | null = null;
    const firstOutcome = new Promise<SendOutcome>((r) => (first = r));
    const deadline = Date.now() + WATCH_MINUTES * 60_000;

    const watch = async () => {
      while (!finished && Date.now() < deadline) {
        const r = await inspect(page).catch(() => null);
        if (!r) {
          await pause(2500, 3500);
          continue;
        }
        // The person pressed submit themselves (or a page changed after our click).
        if (!submitted && (r.url !== opts.url || r.errors.length)) {
          submitted = true;
          submittedAt = Date.now();
        }
        const v = judge(r, submitted, Date.now() - submittedAt);
        const sig = `${v.state}|${v.message}|${v.details.join("|")}`;
        if (v.state === "sent") {
          finished = true;
          hooks.onState({ state: "sent", message: v.message, shot: await shot(page), active: false });
          hooks.onSent(r.url);
          first?.({ status: "sent", message: v.message, confirmationUrl: r.url });
          setTimeout(() => browser.close().catch(() => undefined), 8000).unref?.();
          return;
        }
        if (v.state === "code" && !codeTried && hooks.findCode) {
          codeTried = true;
          hooks.onState({ state: "code", message: "The site emailed you a code. Looking for it in your inbox…", shot: await shot(page) });
          const code = await hooks.findCode(new Date(submittedAt - 60_000)).catch(() => null);
          if (code && r.codeSelector) {
            await page.locator(r.codeSelector).first().fill(code).catch(() => undefined);
            await pause(600, 1200);
            await clickSubmit(page).catch(() => false);
            submittedAt = Date.now();
            hooks.onState({ state: "checking", message: "Found the code in your email and entered it." });
            last = "";
            continue;
          }
          v.message = code
            ? `The code from your email is ${code}. Type it into the window.`
            : "The site emailed you a code. Copy it from your email into the window (connect your email to have this done for you).";
        }
        if (sig !== last) {
          last = sig;
          hooks.onState({ state: v.state, message: v.message, details: v.details, shot: await shot(page) });
        }
        if (v.state !== "checking" && first) {
          first({ status: "needs_you", message: v.message });
          first = null;
        }
        await pause(2500, 3500);
      }
      if (!finished) {
        finished = true;
        hooks.onState({ state: "closed", message: `Stopped watching after ${WATCH_MINUTES} minutes and closed the window.`, active: false });
        await browser.close().catch(() => undefined);
      }
      first?.({ status: "needs_you", message: "The window closed before the site confirmed." });
    };
    void watch();
    return await firstOutcome;
  } catch (e) {
    const msg = `Something went wrong: ${(e as Error).message.split("\n")[0]}. The window is left open.`;
    hooks.onState({ state: "failed", message: msg });
    return { status: "error", message: msg };
  } finally {
    if (resumePath) setTimeout(() => fs.rmSync(path.dirname(resumePath!), { recursive: true, force: true }), 60 * 60_000).unref?.();
  }
}
