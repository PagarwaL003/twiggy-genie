/**
 * Classifies the user's reply to "Shall I place this order?" WITHOUT an LLM.
 *
 * This is what lets code, not the model, decide when an order is placed: only a
 * clear "yes" (English or Hinglish) while a confirmation is pending places it.
 * Anything with a negation, a hesitation or a change request is NOT a yes.
 * When in doubt the answer is "other", which never places an order.
 */

export type Reply = "yes" | "no" | "other";

const YES = [
  "yes", "y", "yes please", "yep", "yeah", "yup", "ya", "sure", "ok", "okay", "ok go ahead", "go ahead", "go for it",
  "confirm", "confirmed", "i confirm", "place it", "place the order", "place order", "order it", "do it", "proceed",
  "sounds good", "looks good", "perfect", "done", "haan", "han", "ha", "haa", "haanji", "haan ji", "ji haan", "theek hai",
  "thik hai", "theek h", "kar do", "kardo", "karo", "chalo", "bilkul", "pakka", "haan kar do", "haan order kar do",
  "order kar do", "yes place it", "yes confirm", "yes go ahead", "yes order it",
];

const NO_WORDS = [
  "no", "nope", "nah", "not", "don't", "dont", "do not", "cancel", "stop", "wait", "hold", "hold on", "change", "instead",
  "but", "remove", "swap", "replace", "add", "make it", "actually", "nahi", "nahin", "mat", "ruko", "ruk", "abhi nahi",
  "later", "?",
];

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[!.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyReply(text: string): Reply {
  const t = normalise(text);
  if (!t) return "other";
  const padded = ` ${t} `;
  const hasNo = NO_WORDS.some((w) => (w === "?" ? t.includes("?") : padded.includes(` ${w} `)));
  if (YES.includes(t) && !hasNo) return "yes";
  if (hasNo) {
    // A bare refusal ("no", "nahi", "cancel it") is a no; anything longer is an edit or a question.
    return /^(no|nope|nah|nahi|nahin|cancel|cancel it|don't|dont|stop|mat karo|rehne do)( thanks| thank you| please)?$/.test(t)
      ? "no"
      : "other";
  }
  // Short yes with filler ("yes thanks", "ok cool", "haan bhai")
  const words = t.split(" ");
  if (words.length <= 4 && YES.includes(words[0]) && words.slice(1).every((w) => FILLER.has(w))) return "yes";
  return "other";
}

const FILLER = new Set(["please", "pls", "plz", "thanks", "thank", "you", "bhai", "ji", "cool", "great", "now", "na", "yaar"]);
