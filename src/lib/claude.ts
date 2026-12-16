import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

/** Override with JOBHUNT_MODEL in .env if you want a cheaper or different model. */
export const MODEL = process.env.JOBHUNT_MODEL ?? "claude-opus-5-5";

let client: Anthropic | undefined;

/** Credentials come from ANTHROPIC_API_KEY in .env (or `ant auth login`). Never hardcode a key. */
export function claude(): Anthropic {
  client ??= new Anthropic();
  return client;
}

type Effort = "low" | "medium" | "high";

/**
 * One Claude call that must return JSON matching `schema`.
 * Uses server-side fallbacks so a safety decline on the main model retries on another one.
 */
export async function structured<S extends z.ZodType>(
  schema: S,
  opts: {
    system: string;
    content: Anthropic.Beta.BetaContentBlockParam[] | string;
    effort?: Effort;
    maxTokens?: number;
  },
): Promise<z.infer<S>> {
  const res = await claude().beta.messages.parse({
    model: MODEL,
    max_tokens: opts.maxTokens ?? 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: opts.system,
    output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(schema) },
    messages: [{ role: "user", content: opts.content }],
  });
  if (res.stop_reason === "refusal") {
    throw new Error("Claude declined this request.");
  }
  if (res.stop_reason === "max_tokens") {
    throw new Error("Claude's answer was cut off. Try again.");
  }
  if (res.parsed_output == null) {
    throw new Error("Claude returned an answer that didn't match the expected format.");
  }
  return res.parsed_output as z.infer<S>;
}

export function hasApiKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
