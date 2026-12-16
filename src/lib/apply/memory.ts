import "server-only";
import { getDb, parseJson } from "../db";
import type { FormField } from "./form";

/**
 * Saved answers: what the person typed on one application form, offered again when another form asks the same
 * question (work authorization, sponsorship, start date, "how did you hear about us"...).
 */
export interface SavedAnswer {
  key: string;
  label: string;
  value: string;
  values: string[];
  uses: number;
  updatedAt: string;
}

const STOP = /\b(please|kindly|the|a|an|your|you|do|are|is|of|to|for|in|on|with|this|that|currently|optional|required)\b/g;

/** "Are you legally authorized to work in the U.S.? *" and "Legally authorized to work in the US" give the same key. */
export function questionKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/u\.s\.a?\.?|united states( of america)?|\busa\b/g, "us")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(STOP, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Long, job-specific writing ("Why us?", cover letters) isn't worth reusing word for word. */
export function worthSaving(field: FormField, value: string, values: string[]): boolean {
  if (field.type === "file") return false;
  if (!value.trim() && values.length === 0) return false;
  if (value.length > 300) return false;
  if (/^\s*why\b|cover letter|tell us|describe|explain|what (excites|interests|draws)/i.test(field.label)) return false;
  return questionKey(field.label).length >= 3;
}

export function saveAnswer(field: FormField, value: string, values: string[]) {
  if (!worthSaving(field, value, values)) return;
  getDb()
    .prepare(
      `INSERT INTO saved_answers (key, label, value, vals) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET label = excluded.label, value = excluded.value, vals = excluded.vals, updated_at = datetime('now')`,
    )
    .run(questionKey(field.label), field.label, value, JSON.stringify(values));
}

export function listSavedAnswers(): SavedAnswer[] {
  const rows = getDb().prepare("SELECT * FROM saved_answers ORDER BY updated_at DESC").all() as Record<string, unknown>[];
  return rows.map((r) => ({
    key: String(r.key),
    label: String(r.label),
    value: String(r.value),
    values: parseJson<string[]>(r.vals, []),
    uses: Number(r.uses),
    updatedAt: String(r.updated_at),
  }));
}

export function updateSavedAnswer(key: string, value: string) {
  getDb().prepare("UPDATE saved_answers SET value = ?, updated_at = datetime('now') WHERE key = ?").run(value, key);
}

export function deleteSavedAnswer(key: string) {
  getDb().prepare("DELETE FROM saved_answers WHERE key = ?").run(key);
}

export function markUsed(keys: string[]) {
  const st = getDb().prepare("UPDATE saved_answers SET uses = uses + 1 WHERE key = ?");
  for (const k of keys) st.run(k);
}

/** Pick the option that matches a saved value, ignoring case and punctuation. */
export function matchOption(options: string[], value: string): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const v = norm(value);
  return options.find((o) => norm(o) === v) ?? options.find((o) => v.length > 1 && norm(o).startsWith(v)) ?? null;
}

/**
 * Fill fields from saved answers when the question is the same. Returns index -> answer for the fields it filled.
 * Choice fields are only filled when the saved value is one of this form's options.
 */
export function recallAnswers(fields: FormField[], saved: SavedAnswer[]): Map<number, { value: string; values: string[]; key: string }> {
  const byKey = new Map(saved.map((s) => [s.key, s]));
  const out = new Map<number, { value: string; values: string[]; key: string }>();
  fields.forEach((f, i) => {
    if (f.type === "file") return;
    const s = byKey.get(questionKey(f.label));
    if (!s) return;
    if (f.type === "checkbox" && f.group) {
      const vals = s.values.map((v) => matchOption(f.options ?? [], v)).filter((v): v is string => !!v);
      if (vals.length) out.set(i, { value: "", values: vals, key: s.key });
      return;
    }
    if (["select", "radio", "combobox"].includes(f.type) && f.options?.length) {
      const opt = matchOption(f.options, s.value);
      if (opt) out.set(i, { value: opt, values: [], key: s.key });
      return;
    }
    out.set(i, { value: s.value, values: [], key: s.key });
  });
  return out;
}
