import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright-core";
import { extractFormInPage, formUrl } from "@/lib/apply/form";
import type { DraftAnswer } from "@/lib/apply/draft";

// Uses a locally installed Chrome. Set JOBHUNT_TEST_BROWSER to its path; skipped when none is found.
const exe = [process.env.JOBHUNT_TEST_BROWSER, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const html = fs.readFileSync(path.join(__dirname, "fixtures", "lever-apply.html"), "utf8");

describe("formUrl", () => {
  it("points at each ATS's application page", () => {
    expect(formUrl({ ats: "lever", ats_board: "soundco", ats_job_id: "abc", apply_url: "x" })).toBe("https://jobs.lever.co/soundco/abc/apply");
    expect(formUrl({ ats: "greenhouse", ats_board: "soundco", ats_job_id: "7", apply_url: "x" })).toBe(
      "https://boards.greenhouse.io/embed/job_app?for=soundco&token=7",
    );
    expect(formUrl({ ats: "other", ats_board: null, ats_job_id: null, apply_url: "https://co.com/jobs/1" })).toBe("https://co.com/jobs/1");
  });
});

describe.skipIf(!exe)("reading and filling a real form", () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ executablePath: exe, headless: true });
    page = await browser.newPage();
  });
  afterAll(async () => browser?.close());

  it("describes every question on the application form", async () => {
    await page.setContent(html);
    const snap = await page.evaluate(extractFormInPage);
    const byLabel = Object.fromEntries(snap.fields.map((f) => [f.label, f]));
    expect(snap.fields.map((f) => f.label)).toEqual([
      "Resume/CV",
      "Full name",
      "Email",
      "Phone",
      "LinkedIn URL",
      "Why do you want to work at SoundCo?",
      "Are you legally authorized to work in the US?",
      "Which areas interest you?",
      "Gender (voluntary)",
    ]);
    expect(byLabel["Resume/CV"]).toMatchObject({ type: "file", required: true });
    expect(byLabel["Full name"]).toMatchObject({ type: "text", required: true, selector: "#name" });
    expect(byLabel["Are you legally authorized to work in the US?"]).toMatchObject({ type: "select", options: ["Yes", "No"] });
    expect(byLabel["Which areas interest you?"]).toMatchObject({ type: "checkbox", group: "areas", options: ["DSP", "Web", "Machine learning"] });
    expect(byLabel["Gender (voluntary)"].options).toContain("Decline to self-identify");
    expect(snap.hasCaptcha).toBe(false);
    expect(snap.needsAccount).toBe(false);
  });

  it("handles Greenhouse-style file buttons and custom dropdowns", async () => {
    await page.setContent(`<form>
      <div class="field"><label>Resume/CV ✱</label><button type="button">Attach</button>
        <input type="file" id="resume" aria-label="Attach" style="display:none" required></div>
      <div class="field"><label>Cover Letter</label><button type="button">Attach</button>
        <input type="file" id="cover_letter" aria-label="Attach" style="display:none"></div>
      <div class="field"><label for="question_1">Do you need sponsorship? ✱</label>
        <div class="select__control"><input id="question_1" role="combobox" aria-expanded="false">
        <input aria-hidden="false" tabindex="-1" style="width:10px;height:10px"></div></div>
      <label for="first_name">First Name</label><input id="first_name">
    </form>`);
    const snap = await page.evaluate(extractFormInPage);
    expect(snap.fields.map((f) => [f.label, f.type])).toEqual([
      ["Resume/CV", "file"],
      ["Cover letter", "file"],
      ["Do you need sponsorship?", "combobox"],
      ["First Name", "text"],
    ]);
  });

  it("fills the approved answers and submits", async () => {
    await page.setContent(html);
    const snap = await page.evaluate(extractFormInPage);
    const { fillForm } = await import("@/lib/apply/submit");
    const answer = (label: string, value: string, values: string[] = []): DraftAnswer => ({
      field: snap.fields.find((f) => f.label === label)!,
      value,
      values,
      source: "profile",
      note: "",
    });
    const resume = path.join(__dirname, "fixtures", "linkedin-search.html");
    const problems = await fillForm(
      page,
      [
        { ...answer("Resume/CV", ""), source: "resume" },
        answer("Full name", "Test Person"),
        answer("Email", "test@example.com"),
        answer("Why do you want to work at SoundCo?", "Because audio."),
        answer("Are you legally authorized to work in the US?", "Yes"),
        answer("Which areas interest you?", "", ["DSP", "Machine learning"]),
        answer("Gender (voluntary)", "Decline to self-identify"),
      ],
      resume,
    );
    expect(problems).toEqual([]);
    const values = await page.evaluate(() => ({
      name: (document.querySelector("#name") as HTMLInputElement).value,
      why: (document.querySelector("#why") as HTMLTextAreaElement).value,
      auth: (document.querySelector("#auth") as HTMLSelectElement).value,
      areas: Array.from(document.querySelectorAll<HTMLInputElement>("input[name=areas]:checked")).map((i) => i.value),
      gender: document.querySelector<HTMLInputElement>("input[name=eeo_gender]:checked")?.value,
      file: (document.querySelector("input[type=file]") as HTMLInputElement).files?.[0]?.name,
    }));
    expect(values).toEqual({ name: "Test Person", why: "Because audio.", auth: "Yes", areas: ["dsp", "ml"], gender: "d", file: "linkedin-search.html" });
  }, 30000);
});
