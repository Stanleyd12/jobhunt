import type { Page } from "playwright-core";

/** One question on a real application form, normalised across ATS vendors. */
export interface FormField {
  /** Stable CSS selector for the control (or the first control of a radio/checkbox group). */
  selector: string;
  /** For radio/checkbox groups: the shared name attribute. */
  group?: string;
  label: string;
  type: "text" | "email" | "tel" | "url" | "number" | "date" | "textarea" | "select" | "combobox" | "radio" | "checkbox" | "file";
  required: boolean;
  options?: string[];
  description?: string;
}

export interface FormSnapshot {
  url: string;
  title: string;
  fields: FormField[];
  hasCaptcha: boolean;
  /** When the form needs an account first (Workday, iCIMS...). */
  needsAccount: boolean;
}

/** Where the application form lives for each ATS. */
export function formUrl(job: { ats: string; ats_board: string | null; ats_job_id: string | null; apply_url: string }): string {
  if (job.ats === "greenhouse" && job.ats_board && job.ats_job_id) {
    return `https://job-boards.greenhouse.io/${job.ats_board}/jobs/${job.ats_job_id}`;
  }
  if (job.ats === "lever" && job.ats_board && job.ats_job_id) {
    return `https://jobs.lever.co/${job.ats_board}/${job.ats_job_id}/apply`;
  }
  if (job.ats === "ashby" && job.ats_board && job.ats_job_id) {
    return `https://jobs.ashbyhq.com/${job.ats_board}/${job.ats_job_id}/application`;
  }
  return job.apply_url;
}

/**
 * Runs inside the page. Finds the application form and describes every visible control.
 * Kept free of outside references because Playwright serialises it into the browser.
 */
export function extractFormInPage(): Omit<FormSnapshot, "url"> {
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\s*[*✱]\s*$/, "").trim();
  const visible = (el: Element) => {
    const h = el as HTMLElement;
    if (h.getAttribute("type") === "file") return true; // file inputs are often visually hidden behind a button
    const r = h.getBoundingClientRect();
    const st = getComputedStyle(h);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const cssEscape = (s: string) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/([^a-zA-Z0-9_-])/g, "\\$1"));
  const selectorFor = (el: Element): string => {
    if (el.id && document.querySelectorAll(`#${cssEscape(el.id)}`).length === 1) return `#${cssEscape(el.id)}`;
    const name = el.getAttribute("name");
    if (name) {
      const sel = `${el.tagName.toLowerCase()}[name="${name.replace(/"/g, '\\"')}"]`;
      if (document.querySelectorAll(sel).length === 1) return sel;
    }
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.body) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      const same = parent ? Array.from(parent.children).filter((c) => c.tagName === cur!.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
      if (cur.id) {
        parts[0] = `#${cssEscape(cur.id)}`;
        break;
      }
      cur = parent;
    }
    return parts.join(" > ");
  };
  const labelFor = (el: Element): string => {
    const id = el.id;
    if (id) {
      const l = document.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`);
      if (l && clean(l.textContent)) return clean(l.textContent);
    }
    const aria = el.getAttribute("aria-label");
    if (aria) return clean(aria);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by
        .split(/\s+/)
        .map((i) => document.getElementById(i)?.textContent)
        .join(" ");
      if (clean(t)) return clean(t);
    }
    const wrap = el.closest("label");
    if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
    // Walk up to the nearest container that has a label-ish element or text before the control.
    let box: Element | null = el.parentElement;
    for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
      const l = box.querySelector("label, legend, .application-label, [class*='label'], [class*='question']");
      if (l && !l.contains(el) && clean(l.textContent)) return clean(l.textContent);
    }
    return clean(el.getAttribute("placeholder")) || clean(el.getAttribute("name"));
  };
  const isRequired = (el: Element) => {
    if ((el as HTMLInputElement).required || el.getAttribute("aria-required") === "true") return true;
    // Many boards mark required questions with a * or ✱ next to the label instead of the required attribute.
    const id = el.id;
    const label = id ? document.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`) : null;
    const box = label ?? el.closest("label, .application-question, [class*='question'], [class*='field']");
    return /[*✱]/.test(box?.textContent ?? "");
  };

  // Pick the form with the most controls (application pages often have a search form too).
  const forms = Array.from(document.querySelectorAll("form"));
  const root: ParentNode =
    forms.sort((a, b) => b.querySelectorAll("input, textarea, select").length - a.querySelectorAll("input, textarea, select").length)[0] ??
    document;

  const fields: FormField[] = [];
  const seenGroups = new Set<string>();
  const controls = Array.from(root.querySelectorAll("input, textarea, select"));
  for (const el of controls) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") ?? (tag === "textarea" ? "textarea" : tag === "select" ? "select" : "text")).toLowerCase();
    if (["hidden", "submit", "button", "reset", "image", "search"].includes(type)) continue;
    if (!visible(el)) continue;
    if (el.closest("[aria-hidden='true']") && type !== "file") continue;

    if (type === "radio" || type === "checkbox") {
      const name = el.getAttribute("name") ?? "";
      const group = name ? Array.from(root.querySelectorAll(`input[name="${name.replace(/"/g, '\\"')}"]`)) : [el];
      if (name && group.length > 1) {
        if (seenGroups.has(name)) continue;
        seenGroups.add(name);
        const fs = el.closest("fieldset");
        const legend = clean(fs?.querySelector("legend")?.textContent) || labelFor(fs ?? el.parentElement ?? el);
        fields.push({
          selector: selectorFor(el),
          group: name,
          label: legend,
          type: type as "radio" | "checkbox",
          required: group.some((g) => (g as HTMLInputElement).required) || /\*\s*$/.test(fs?.textContent ?? ""),
          options: group.map((g) => labelFor(g)),
        });
        continue;
      }
    }

    const label = labelFor(el);
    const field: FormField = {
      selector: selectorFor(el),
      label,
      type:
        tag === "textarea"
          ? "textarea"
          : tag === "select"
            ? "select"
            : el.getAttribute("role") === "combobox"
              ? "combobox"
              : (["email", "tel", "url", "number", "date", "file", "checkbox", "radio"].includes(type) ? type : "text") as FormField["type"],
      required: isRequired(el),
    };
    if (tag === "select") {
      field.options = Array.from((el as HTMLSelectElement).options)
        .map((o) => clean(o.textContent))
        .filter((o) => o && !/^(select|choose|--)/i.test(o));
    }
    if (field.type === "combobox") {
      const listId = el.getAttribute("aria-controls") ?? el.getAttribute("aria-owns");
      const list = listId ? document.getElementById(listId) : null;
      const opts = list ? Array.from(list.querySelectorAll("[role='option']")).map((o) => clean(o.textContent)) : [];
      if (opts.length) field.options = opts;
    }
    const descId = el.getAttribute("aria-describedby");
    if (descId) field.description = clean(document.getElementById(descId)?.textContent) || undefined;
    fields.push(field);
  }

  const html = document.documentElement.innerHTML;
  return {
    title: clean(document.title),
    fields: fields.filter((f) => f.label || f.type === "file"),
    hasCaptcha: /recaptcha|hcaptcha|turnstile|g-recaptcha/i.test(html),
    needsAccount:
      /myworkdayjobs\.com|icims\.com|taleo\.net|successfactors/i.test(location.href) ||
      (!!document.querySelector("input[type='password']") && fields.length < 6),
  };
}

export async function readForm(page: Page, url: string): Promise<FormSnapshot> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  // Some boards show the description first with an "Apply" button that reveals the form.
  const hasForm = await page.locator("form input:visible, form textarea:visible").count();
  if (hasForm < 3) {
    const apply = page.getByRole("button", { name: /^apply( for this job| now)?$/i }).or(page.getByRole("link", { name: /^apply( for this job| now)?$/i }));
    if (await apply.first().isVisible().catch(() => false)) {
      await apply.first().click();
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
    }
  }
  const snap = await page.evaluate(extractFormInPage);
  return { url: page.url(), ...snap };
}
