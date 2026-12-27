/**
 * Which LLMs Genie uses, in order. Both default to free tiers:
 *   1. Google Gemini (Google AI Studio key)  GOOGLE_GENERATIVE_AI_API_KEY, GENIE_MODEL
 *   2. Groq                                   GROQ_API_KEY, GENIE_FALLBACK_MODEL
 * A provider without a key is skipped. If the first model fails before it has
 * produced anything (rate limit, outage), the turn is retried on the next one.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type NamedModel = { id: string; model: LanguageModel };

export const DEFAULT_PRIMARY = "gemini-3.5-flash-lite";
export const DEFAULT_FALLBACK = "openai/gpt-oss-120b";

export function configuredModels(env: NodeJS.ProcessEnv = process.env): NamedModel[] {
  const out: NamedModel[] = [];
  if (env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const id = env.GENIE_MODEL || DEFAULT_PRIMARY;
    out.push({ id: `google:${id}`, model: createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(id) });
  }
  if (env.GROQ_API_KEY) {
    const id = env.GENIE_FALLBACK_MODEL || DEFAULT_FALLBACK;
    out.push({ id: `groq:${id}`, model: createGroq({ apiKey: env.GROQ_API_KEY })(id) });
  }
  return out;
}
