export type AtsKind = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "workday" | "other" | "linkedin" | "external" | "oracle";

/** Jobs we can't fill in for the person: they apply on the site's own page. */
export const OFFSITE_ATS: readonly string[] = ["linkedin", "external", "workday", "oracle"];
export const canQuickApply = (ats: string) => !OFFSITE_ATS.includes(ats);

/** A posting on the company's own careers site or ATS, normalised across vendors. */
export interface AtsJob {
  ats: AtsKind;
  board: string | null;
  jobId: string | null;
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  salary: string | null;
  description: string | null; // plain text
  applyUrl: string;
  postedAt: string | null;
}

export interface AtsRef {
  ats: AtsKind;
  board: string | null;
  jobId: string | null;
}
