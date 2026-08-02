import OpenAI from "openai";

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  // Log a warning but don't crash — endpoints will return a structured error when called
  console.warn("[hasi-assist] OPENAI_API_KEY is not set. AI assist endpoints will be non-functional.");
}

export const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-4o-mini";

export const openaiClient = new OpenAI({
  apiKey: apiKey ?? "placeholder-not-set",
});
