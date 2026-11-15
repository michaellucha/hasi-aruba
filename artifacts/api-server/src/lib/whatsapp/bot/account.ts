/**
 * Customer accounts on WhatsApp. A customer's account is their WhatsApp number: it is made the
 * first time they send a request (or link one), and "account" / "mi cuenta" sends a one-time
 * link that opens it on the website. A customer with an email account connects this number by
 * sending the code from their profile page.
 */
import { logger } from "../../logger";
import { sendText } from "../cloudApi";
import { attachOwnedRequests, connectWhatsapp, createLoginToken, findOrCreateAccountForWa } from "../../customerPhone";
import { saveState, setLanguage, type Contact } from "./contacts";
import { siteLang, t, type Lang } from "./messages";
import { langParam, publicUrl } from "./util";

const strip = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}: ]+/gu, " ").replace(/\s+/g, " ").trim();

/** "account", "mi cuenta", "Hasi: my account" (the website's "Continue with WhatsApp" button sends the last form). */
const ACCOUNT_RE = /^(hasi:? ?)?(account|my account|login|log in|sign in|my profile|cuenta|mi cuenta|kuenta|mi kuenta|iniciar sesion|entrar|acceder|mi perfil|bo cuenta|drenta|mi login|mi account)$/;
const CONNECT_RE = /^(?:hasi:? ?)?connect ([a-z0-9]{10})$/;

const ES_WORDS = /\b(cuenta|iniciar sesion|entrar|acceder|perfil)\b/;
const PAP_WORDS = /^(hasi:? ?)?(bo cuenta|drenta|mi login|mi account)$/;

/**
 * Someone whose first message is "mi cuenta" (the Spanish website's "Continuar con WhatsApp")
 * has not chosen a language yet: the words they sent choose it. English words change nothing.
 */
async function languageFromWords(c: Contact, s: string): Promise<void> {
  if (c.state.langSet) return;
  const lang: Lang | null = PAP_WORDS.test(s) ? "pap" : ES_WORDS.test(s) ? "es" : null;
  if (!lang) return;
  await setLanguage(c.waId, lang);
  c.language = lang;
  c.state = { ...c.state, langSet: true };
  await saveState(c.waId, c.state);
}

export function asksForAccount(text: string): boolean {
  return ACCOUNT_RE.test(strip(text));
}

/** Make sure this number has its account, with the requests it owns on WhatsApp in it. Never throws. */
export async function ensureAccount(c: Contact): Promise<string | null> {
  if (c.providerId) return null; // a provider's number is not a customer account
  try {
    const account = await findOrCreateAccountForWa(c.waId, c.profileName, siteLang(c.language));
    await attachOwnedRequests(account.id, c.waId);
    return account.id;
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp: customer account not created");
    return null;
  }
}

/** Send the one-time link that opens the account on the website. */
export async function sendAccountLink(c: Contact): Promise<boolean> {
  const accountId = await ensureAccount(c);
  if (!accountId) return false;
  const token = await createLoginToken(accountId);
  await sendText(c.waId, t(c.language, "account.link", { link: `${await publicUrl()}/account/wa/${token}${langParam(c.language)}` }));
  return true;
}

/** Handle "account" and "connect CODE". False when the message is neither. */
export async function handleAccount(c: Contact, text: string): Promise<boolean> {
  const s = strip(text);
  const connect = CONNECT_RE.exec(s);
  if (connect && !c.providerId) {
    const { result } = await connectWhatsapp(connect[1], c.waId);
    await sendText(c.waId, t(c.language,
      result === "connected" || result === "already" ? "account.connected" : result === "number_in_use" ? "account.connect_in_use" : "account.connect_bad"));
    return true;
  }
  if (ACCOUNT_RE.test(s) && !c.providerId) {
    await languageFromWords(c, s);
    return sendAccountLink(c);
  }
  return false;
}
