import type { AtsRef } from "./types";

/**
 * Recognise which ATS a URL belongs to and pull out the board (company slug) and job id.
 * Returns ats "other" for company sites we can't identify.
 */
export function detectAts(rawUrl: string): AtsRef {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { ats: "other", board: null, jobId: null };
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);

  // boards.greenhouse.io/{board}/jobs/{id}, job-boards.greenhouse.io/{board}/jobs/{id}
  // boards.greenhouse.io/embed/job_app?for={board}&token={id}
  if (host.endsWith("greenhouse.io")) {
    if (parts[0] === "embed") {
      return { ats: "greenhouse", board: u.searchParams.get("for"), jobId: u.searchParams.get("token") };
    }
    const i = parts.indexOf("jobs");
    return { ats: "greenhouse", board: parts[0] ?? null, jobId: i >= 0 ? (parts[i + 1] ?? null) : null };
  }
  // Company sites that embed Greenhouse use ?gh_jid=
  if (u.searchParams.get("gh_jid")) {
    return { ats: "greenhouse", board: null, jobId: u.searchParams.get("gh_jid") };
  }
  // jobs.lever.co/{company}/{uuid}[/apply]
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    return { ats: "lever", board: parts[0] ?? null, jobId: parts[1] ?? null };
  }
  // jobs.ashbyhq.com/{org}/{uuid}[/application]
  if (host === "jobs.ashbyhq.com") {
    return { ats: "ashby", board: parts[0] ?? null, jobId: parts[1] ?? null };
  }
  // apply.workable.com/{account}/j/{shortcode}
  if (host === "apply.workable.com") {
    const i = parts.indexOf("j");
    return { ats: "workable", board: parts[0] ?? null, jobId: i >= 0 ? (parts[i + 1] ?? null) : null };
  }
  // jobs.smartrecruiters.com/{company}/{id}-{slug}
  if (host === "jobs.smartrecruiters.com") {
    return { ats: "smartrecruiters", board: parts[0] ?? null, jobId: parts[1]?.split("-")[0] ?? null };
  }
  // {tenant}.wd5.myworkdayjobs.com/{site}/job/{location}/{title}_{reqId}
  if (host.includes(".myworkdayjobs.com")) {
    const last = parts[parts.length - 1] ?? "";
    const req = last.includes("_") ? last.slice(last.lastIndexOf("_") + 1) : null;
    return { ats: "workday", board: host.split(".")[0], jobId: req };
  }
  return { ats: "other", board: null, jobId: null };
}

/** Candidate board slugs to try for a company name, e.g. "Acme Labs, Inc." -> ["acmelabs", "acme-labs", "acme"]. */
export function companySlugs(company: string): string[] {
  const words = (re: RegExp) =>
    company
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\s-]/g, " ")
      .replace(re, " ")
      .trim()
      .split(/[\s-]+/)
      .filter(Boolean);
  const legal = words(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh|sa|ag|bv)\b/g);
  const generic = words(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh|sa|ag|bv|company|technologies|technology|labs?|group|holdings|the)\b/g);
  const out = new Set<string>();
  for (const w of [legal, generic]) {
    if (w.length) {
      out.add(w.join(""));
      out.add(w.join("-"));
    }
  }
  if (generic[0] && generic[0].length > 3) out.add(generic[0]);
  return [...out].filter((s) => s.length > 1).slice(0, 5);
}
