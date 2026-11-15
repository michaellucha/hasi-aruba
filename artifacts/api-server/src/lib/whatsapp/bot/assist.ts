/**
 * Hasi Assist for the WhatsApp intake: turn a voice message into text, and guess the service
 * category from the customer's own words, so older customers are not asked to pick from a list.
 * Uses Hasi's existing OpenAI connection and obeys the admin master switch "Enable Hasi Assist".
 * Every failure returns null; the flow then carries on without AI (see intake.ts).
 */
import { toFile } from "openai";
import { openaiClient, OPENAI_MODEL } from "../../openai";
import { getAssistSettings } from "../../assist-limits";
import { logger } from "../../logger";

type Transcriber = (bytes: Buffer, mimeType: string) => Promise<string | null>;
type Classifier = (description: string, categories: { id: string; name: string }[]) => Promise<string | null>;

let transcriberOverride: Transcriber | null = null;
let classifierOverride: Classifier | null = null;

/** Tests: replace the OpenAI calls (pass null to restore). */
export function setAssistForTests(o: { transcribe?: Transcriber | null; classify?: Classifier | null }): void {
  if (o.transcribe !== undefined) transcriberOverride = o.transcribe;
  if (o.classify !== undefined) classifierOverride = o.classify;
}

/** The admin switches: "Enable Hasi Assist" for everything, plus "Job Draft" for the category guess. */
async function assistOn(feature: "voice" | "category"): Promise<boolean> {
  if (!process.env["OPENAI_API_KEY"]) return false;
  const s = await getAssistSettings().catch(() => null);
  if (!s || s.assistEnabled === false) return false;
  return feature === "voice" || s.assistJobEnabled !== false;
}

/** Voice messages above this size (about 2+ minutes of WhatsApp audio) are refused. */
export const MAX_VOICE_BYTES = 1_500_000;

/** A WhatsApp voice message as text, or null. */
/** Example sentences in the person's language: they steer the spelling and keep Papiamento Papiamento. */
const VOICE_PROMPTS: Record<string, string> = {
  pap: "Bon dia. Mi airco ta kore awa. E tubo di baño ta lek. E luz no ta traha. Mi mester un tecnico pa drecha e porta.",
  es: "Buenos días. Mi aire acondicionado gotea agua. La tubería del baño tiene una fuga. No hay luz en la casa.",
  en: "Hello. My AC is leaking water. The bathroom pipe is leaking. The lights in the house don't work.",
};

export async function transcribeVoice(bytes: Buffer, mimeType: string, lang = "en"): Promise<string | null> {
  if (transcriberOverride) return transcriberOverride(bytes, mimeType);
  if (!(await assistOn("voice"))) return null;
  try {
    const type = mimeType.split(";")[0].trim() || "audio/ogg";
    const ext = type.includes("mpeg") ? "mp3" : type.includes("mp4") || type.includes("m4a") || type.includes("aac") ? "m4a" : "ogg";
    const res = await openaiClient.audio.transcriptions.create({
      file: await toFile(bytes, `voice.${ext}`, { type }),
      model: process.env["OPENAI_TRANSCRIBE_MODEL"] || "gpt-4o-transcribe",
      // Write down what was said, in the language it was said in (no translation).
      prompt: VOICE_PROMPTS[lang] ?? VOICE_PROMPTS["en"],
      ...(lang === "es" || lang === "en" ? { language: lang } : {}),
    }, { timeout: 30_000 });
    const text = (res.text ?? "").trim();
    return text.length >= 2 ? text.slice(0, 2000) : null;
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp intake: voice transcription failed");
    return null;
  }
}

/** The best-matching category id for the customer's description, or null. */
export async function guessCategory(description: string, categories: { id: string; name: string }[]): Promise<string | null> {
  if (!categories.length || !description.trim()) return null;
  if (classifierOverride) return classifierOverride(description, categories);
  if (!(await assistOn("category"))) return null;
  try {
    const res = await openaiClient.chat.completions.create({
      model: OPENAI_MODEL,
      temperature: 0,
      max_tokens: 12,
      messages: [
        {
          role: "system",
          content: "You sort home-repair requests in Aruba into one service category. The text may be in Papiamento, English, Spanish or Dutch (for example 'airco' is air conditioning, 'awa ta kore' is a water leak). Answer with the category id only.",
        },
        {
          role: "user",
          content: `Categories:\n${categories.map((c) => `${c.id}: ${c.name}`).join("\n")}\n\nCustomer's words:\n${description.slice(0, 1500)}`,
        },
      ],
    }, { timeout: 15_000 });
    const token = (res.choices[0]?.message?.content ?? "").trim().match(/[\w-]+/)?.[0] ?? "";
    return categories.find((c) => c.id === token)?.id ?? null;
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp intake: category guess failed");
    return null;
  }
}
