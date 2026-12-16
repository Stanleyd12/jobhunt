import { describe, expect, it } from "vitest";
import { matchOption, questionKey, recallAnswers, worthSaving, type SavedAnswer } from "@/lib/apply/memory";
import type { FormField } from "@/lib/apply/form";

const field = (label: string, type: FormField["type"] = "text", options?: string[]): FormField => ({ selector: "#x", label, type, required: true, options });
const saved = (label: string, value: string, values: string[] = []): SavedAnswer => ({
  key: questionKey(label), label, value, values, uses: 0, updatedAt: "",
});

describe("saved answers", () => {
  it("treats differently worded copies of a question as the same", () => {
    expect(questionKey("Are you legally authorized to work in the U.S.? *")).toBe(questionKey("Are you legally authorized to work in the United States?"));
    expect(questionKey("How did you hear about this job?")).toBe(questionKey("How did you hear about the job"));
  });

  it("fills a later form, matching that form's own options", () => {
    const fields = [
      field("Will you now or in the future require sponsorship?", "select", ["Yes", "No"]),
      field("Earliest start date"),
      field("Why do you want to work here?", "textarea"),
      field("Pronouns", "select", ["He/him", "She/her"]),
    ];
    const got = recallAnswers(fields, [
      saved("Will you now or in the future require sponsorship", "no"),
      saved("Earliest start date?", "Two weeks after an offer"),
      saved("Pronouns", "They/them"),
    ]);
    expect(got.get(0)?.value).toBe("No");
    expect(got.get(1)?.value).toBe("Two weeks after an offer");
    expect(got.has(2)).toBe(false);
    expect(got.has(3)).toBe(false); // saved value isn't one of this form's options
  });

  it("doesn't save job-specific writing or files", () => {
    expect(worthSaving(field("Why do you want to work at Splice?", "textarea"), "Because...", [])).toBe(false);
    expect(worthSaving(field("Resume", "file"), "x", [])).toBe(false);
    expect(worthSaving(field("Desired salary"), "$130,000", [])).toBe(true);
  });

  it("matches options loosely", () => {
    expect(matchOption(["Yes, I am", "No"], "yes, i am")).toBe("Yes, I am");
    expect(matchOption(["Yes", "No"], "maybe")).toBeNull();
  });
});
