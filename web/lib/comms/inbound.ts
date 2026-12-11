// What an incoming patient message is before any model sees it (ARC-131): an opt-out, a
// keyed answer, or a message without text. Shared by the Finnish WhatsApp path
// (whatsapp.ts) and its Swiss twin (ch-patient.ts).

import type { PatientLang } from "./scripts";

/** Lowercase words, without punctuation, quotes or emoji. "Don't" is one word, "dont". */
function wordsOf(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘`´]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const terms = (list: readonly string[]) => list.map((t) => t.split(" ")).sort((a, b) => b.length - a.length);

// A stop word that can also be about a medicine ("should I stop taking it?"): it counts only
// when every other word of the message is one of FILLERS.
const STRONG = terms([
  // en
  "stop", "quit", "unsubscribe", "optout", "opt out", "leave me alone",
  "dont text", "dont message", "dont contact", "dont write", "dont send",
  "do not text", "do not message", "do not contact", "do not write", "do not send",
  // de
  "stopp", "stoppen", "abmelden", "abbestellen", "austragen", "aufhören", "aufhoren",
  "keine nachrichten", "keine nachricht", "keine sms", "keine weiteren nachrichten",
  "nicht mehr schreiben", "nicht mehr senden", "nicht mehr kontaktieren",
  // fi
  "lopeta", "lopettakaa", "lopettaa", "lopetan", "ei viestejä", "älä lähetä", "älkää lähettäkö", "älä laita",
  // sv
  "sluta", "stoppa", "avregistrera", "skicka inte", "sluta skicka",
]);

// "No more" and "ei enää" ("not any more") also answer a question of the agent ("anything else?",
// "do you still take it?"): they count only when the message says what should end, the messages or the calls.
const NO_MORE = terms(["no more", "ei enää", "inga fler", "inga mer"]);
const WHAT_ENDS = new Set([
  "messages", "message", "msgs", "texts", "text", "sms", "whatsapp", "reminders", "notifications", "calls", "call",
  "nachrichten", "nachricht", "anrufe", "viestit", "viestejä", "viesti", "tekstiviestit", "puheluita", "meddelanden", "meddelande", "samtal",
]);

// "Don't call" asks for the other channel when the message names it ("don't call, text me"): then it is no opt-out.
const NO_CALL = terms(["dont call", "do not call", "nicht mehr anrufen"]);
const WRITTEN = new Set(["text", "texts", "message", "messages", "sms", "whatsapp", "write", "nachricht", "nachrichten", "schreiben", "viesti", "viestit", "meddelande", "meddelanden"]);
const BOTH = new Set(["or", "and", "nor"]);

// "Will it stop?", "That will stop": the stop word has a subject that is not the pharmacy, so it is about something else.
const SUBJECTS = new Set(["it", "that", "this", "these", "those"]);
const MODALS = new Set(["can", "could", "would", "will"]);

// Words that also end a reservation or a question ("can I cancel my pickup?", "when does it end?"):
// they count only alone, or with a polite word or the word for the messages.
const WEAK = terms(["cancel", "end", "avsluta", "avbryt", "beenden", "kündigen", "peruuta", "peru"]);

const POLITE = [
  "please", "pls", "plz", "thanks", "thank", "you", "ok", "okay", "now",
  "bitte", "danke", "dankeschön", "jetzt", "sofort",
  "kiitos", "nyt", "heti", "okei",
  "tack", "nu", "snälla",
];
const MESSAGES = [
  "messages", "message", "msgs", "texts", "text", "sms", "whatsapp", "reminders", "notifications", "subscription", "all",
  "nachrichten", "nachricht", "abo", "alle", "alles",
  "viestit", "viestejä", "viesti", "viestien", "tekstiviestit", "kaikki",
  "meddelanden", "meddelande", "allt",
];
const WEAK_FILLERS = new Set([...POLITE, ...MESSAGES]);
const FILLERS = new Set([
  ...WEAK_FILLERS,
  // en
  "it", "that", "this", "these", "those", "them", "everything", "me", "us", "my", "from", "of", "to", "the", "a", "with", "and",
  "messaging", "texting", "sending", "send", "contacting", "contact", "calling", "calls", "call", "writing",
  "again", "anymore", "any", "more", "just", "can", "could", "would", "will", "yes", "right", "away", "immediately", "or",
  // de
  "mir", "mich", "uns", "mehr", "nur", "ja", "einfach", "schreiben", "anrufe",
  // fi
  "minulle", "minua", "enää", "vain", "kyllä", "puheluita",
  // sv
  "mig", "mer", "fler", "längre", "bara", "ja", "samtal",
  // the weak words, next to a strong one ("stop, cancel")
  ...WEAK.map((t) => t.join(" ")),
]);

/** Marks the words that belong to a term; true when at least one term was found. */
function mark(words: readonly string[], list: readonly string[][], used: boolean[]): boolean {
  let found = false;
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    const term = list.find((t) => t.every((w, k) => words[i + k] === w && !used[i + k]));
    if (!term) continue;
    term.forEach((_, k) => (used[i + k] = true));
    i += term.length - 1;
    found = true;
  }
  return found;
}

/**
 * True when the message ends the Heads-up messages: at most five words, at least one of them a stop
 * word or phrase in English, Finnish, Swedish or German, and nothing else but fillers. "STOP!!",
 * "Stop please", "Stopp bitte", "STOP 🙏", "Keine Nachrichten mehr", "Don't text me again" are opt-outs;
 * "Should I stop taking it?" or "Can I cancel my pickup?" are questions for the agent.
 */
export function isStop(text: string): boolean {
  const words = wordsOf(text);
  if (words.length === 0 || words.length > 5) return false;
  const used = words.map(() => false);
  const strong = mark(words, STRONG, used);
  const noMore = mark(words, NO_MORE, used);
  const noCall = mark(words, NO_CALL, used);
  if (strong || noMore || noCall) {
    const rest = words.filter((_, i) => !used[i]);
    if (!rest.every((w) => FILLERS.has(w))) return false;
    const first = used.indexOf(true);
    if (SUBJECTS.has(MODALS.has(words[first - 1]) ? words[first - 2] : words[first - 1])) return false;
    if (strong) return true;
    if (noMore) return noCall || rest.some((w) => WHAT_ENDS.has(w));
    return !rest.some((w) => WRITTEN.has(w)) || rest.some((w) => BOTH.has(w));
  }
  if (mark(words, WEAK, used)) return words.every((w, i) => used[i] || WEAK_FILLERS.has(w));
  return false;
}

/** "1" or "2" as the whole message (a full stop or ! after it is fine), or null. */
export function bareKey(text: string): "1" | "2" | null {
  const m = /^\s*([12])\s*[.!]?\s*$/.exec(text);
  return m ? (m[1] as "1" | "2") : null;
}

/** The answer to whichHeadsUp: a letter and a key, "A1", "b 2", "2A". Letter 0 is A. */
export function letteredKey(text: string): { letter: number; key: "1" | "2" } | null {
  const t = text.trim().toLowerCase();
  const m = /^([a-e])\s*[-.,:)]?\s*([12])\s*[.!]?$/.exec(t) ?? /^([12])\s*[-.,:]?\s*([a-e])\s*[.!]?$/.exec(t);
  if (!m) return null;
  const [letter, key] = /[12]/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  return { letter: letter.charCodeAt(0) - 97, key: key as "1" | "2" };
}

/** Most Heads-ups the question lists; letters A to E. */
export const MAX_LISTED = 5;

/** The pharmacy's own clock for the day a message was sent: the deployment's country (COMMS_COUNTRY). */
export function timeZoneOf(country: string): string {
  return /switzerland|schweiz|suisse|svizzera/i.test(country) ? "Europe/Zurich" : "Europe/Helsinki";
}

function sentAt(date: Date, lang: PatientLang, timeZone: string): string {
  const locale = lang === "de" ? "de-CH" : "en-GB";
  const day = date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone });
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  return lang === "de" ? `am ${day}, um ${time} Uhr` : `${day} at ${time}`;
}

/**
 * Asked when a "1" or "2" could answer more than one Heads-up. It names no medicine, because
 * whoever holds the phone has not said who they are: the messages are told apart by when they were sent.
 * `sent` oldest first; the letters follow that order. German: DRAFT for a native speaker.
 */
export function whichHeadsUp(sent: readonly Date[], lang: PatientLang, timeZone: string): string {
  const listed = sent.slice(0, MAX_LISTED).map((d, i) => `${String.fromCharCode(65 + i)}, ${lang === "de" ? "gesendet " : "sent "}${sentAt(d, lang, timeZone)}`);
  const list = `${listed.slice(0, -1).join("; ")}${lang === "de" ? "; und " : "; and "}${listed.at(-1)}`;
  return lang === "de"
    ? `Wir haben Ihnen ${listed.length} Nachrichten geschickt, die noch auf Ihre Antwort warten: ${list}. Auf welche antworten Sie? Bitte antworten Sie mit dem Buchstaben und der Zahl, zum Beispiel A1.`
    : `We have sent you ${listed.length} messages that are waiting for your answer: ${list}. Which one are you answering? Please reply with the letter and the number, for example A1.`;
}

/** Sent when a message has no text (a photo, a voice note, a sticker). The model never sees it. German: DRAFT. */
export function textOnly(lang: PatientLang): string {
  return lang === "de"
    ? "Ich kann nur Textnachrichten lesen. Bitte schreiben Sie mir Ihre Frage oder Antwort als Text."
    : "I can only read text messages. Please write your question or answer as text.";
}
