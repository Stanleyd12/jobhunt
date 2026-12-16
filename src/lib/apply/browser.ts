import "server-only";
import type { Browser, BrowserContext } from "playwright-core";

/**
 * Uses the Chrome or Edge already installed on the user's computer, so there is nothing extra to download.
 * Set JOBHUNT_BROWSER_PATH to point at another Chromium-based browser.
 * The profile is a fresh, separate one: it never touches the user's own browser sessions.
 */
export async function launchBrowser(opts: { headless: boolean }): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  const path = process.env.JOBHUNT_BROWSER_PATH;
  if (path) return chromium.launch({ executablePath: path, headless: opts.headless });
  const errors: string[] = [];
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel, headless: opts.headless });
    } catch (e) {
      errors.push(`${channel}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  throw new Error(
    `Couldn't start Chrome or Edge. Install Google Chrome, or set JOBHUNT_BROWSER_PATH in .env. (${errors.join("; ")})`,
  );
}

export async function newContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
  });
}
