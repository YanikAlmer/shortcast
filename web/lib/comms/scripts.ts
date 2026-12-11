// The four Heads-up scripts. The first message a patient hears or reads is always
// one of these, word for word: no model writes it. The agent only takes over once
// the patient answers or asks something (rule R13).
//
// None of them names the medicine: its name alone can reveal a diagnosis (R12).
//
// Each script exists in every patient language (PatientLang). The English text is
// the source; the German one keeps its meaning sentence for sentence. A new
// language is one more block in TEXT and in DEFS.

export type Script = "set_aside" | "solution_ready" | "see_doctor" | "back_in_stock";
export type Action = "pickup" | "callback" | "remind";
export type Channel = "voice" | "whatsapp";
/** The languages a patient can be written to in. The pharmacy's setting picks one (config.patientLang); nothing guesses it. */
export type PatientLang = "en" | "de";
export const PATIENT_LANGS: readonly PatientLang[] = ["en", "de"];

export const SCRIPTS: readonly Script[] = ["set_aside", "solution_ready", "see_doctor", "back_in_stock"];

export function isScript(value: unknown): value is Script {
  return typeof value === "string" && (SCRIPTS as readonly string[]).includes(value);
}

type Option = {
  key: "1" | "2";
  action: Action;
  /** What the pharmacist sees on screen. */
  meaning: string;
  /** How the option is offered: `ask` on a call ("Would you like to …?"), `then` in a text ("Reply 1 …"). */
  offer: { say: string; then: string; ask: string };
  /** What the patient is told once the choice is recorded. */
  ack: string;
};

type ScriptDef = { body: string; options: readonly Option[] };

const CALLBACK: Omit<Option, "key"> = {
  action: "callback",
  meaning: "Wants a call back from the pharmacist",
  offer: { say: "call me", then: "if you'd like our pharmacist to call you back", ask: "have our pharmacist call you back" },
  ack: "Thank you. Our pharmacist will call you back.",
};

const EN_DEFS: Record<Script, ScriptDef> = {
  set_aside: {
    body: "Your regular prescription may be hard to get in the coming weeks, so we've set your next pack aside.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Reserved, pickup this week",
        offer: { say: "pick up", then: "if you'll collect it this week", ask: "pick it up this week" },
        ack: "Thank you. Your pack is reserved and waiting for you this week.",
      },
      { key: "2", ...CALLBACK },
    ],
  },
  solution_ready: {
    body: "Your regular prescription is affected by a shortage. Our pharmacist has a solution ready and would like to go through it with you.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Coming in this week for a pickup and a talk with the pharmacist",
        offer: { say: "pick up", then: "if you'll come by this week for a pickup and a short talk with the pharmacist", ask: "come by this week for a pickup and a short talk with the pharmacist" },
        ack: "Thank you. We'll expect you this week, and the pharmacist will go through it with you.",
      },
      { key: "2", ...CALLBACK },
    ],
  },
  see_doctor: {
    body: "Your regular prescription is affected by a longer shortage. Please book an appointment with your doctor to discuss a new prescription. We've prepared a note for your doctor with the official information, and you can pick it up at the pharmacy.",
    options: [
      { key: "1", ...CALLBACK },
      {
        key: "2",
        action: "remind",
        meaning: "Wants a reminder in a week",
        offer: { say: "remind me", then: "if you'd like a reminder in a week", ask: "get a reminder in a week" },
        ack: "Thank you. We'll remind you in a week.",
      },
    ],
  },
  back_in_stock: {
    body: "Good news: your regular prescription is back in stock, and yours is waiting.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Reserved, pickup this week",
        offer: { say: "pick up", then: "if you'll collect it this week", ask: "pick it up this week" },
        ack: "Thank you. Your pack is waiting for you this week.",
      },
    ],
  },
};

// German (Swiss Standard German: "ss", formal "Sie"). DRAFT: a pharmacist and a
// native speaker must check every line before a patient reads it (plan 5.3).
// `meaning` stays English: it is what the pharmacist's screen and the log store.
const CALLBACK_DE: Omit<Option, "key"> = {
  ...CALLBACK,
  offer: {
    say: "Rückruf",
    then: "wenn unsere Apothekerin oder unser Apotheker Sie zurückrufen soll",
    ask: "sich von unserer Apothekerin oder unserem Apotheker zurückrufen lassen",
  },
  ack: "Danke. Unsere Apothekerin oder unser Apotheker ruft Sie zurück.",
};

const DE_DEFS: Record<Script, ScriptDef> = {
  set_aside: {
    body: "Ihr Dauermedikament ist in den kommenden Wochen vielleicht schwer erhältlich, deshalb haben wir Ihre nächste Packung für Sie zurückgelegt.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Reserved, pickup this week",
        offer: { say: "abholen", then: "wenn Sie die Packung diese Woche abholen", ask: "die Packung diese Woche abholen" },
        ack: "Danke. Ihre Packung ist reserviert und liegt diese Woche für Sie bereit.",
      },
      { key: "2", ...CALLBACK_DE },
    ],
  },
  solution_ready: {
    body: "Ihr Dauermedikament ist von einem Lieferengpass betroffen. Unsere Apothekerin oder unser Apotheker hat eine Lösung bereit und möchte sie mit Ihnen besprechen.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Coming in this week for a pickup and a talk with the pharmacist",
        offer: {
          say: "abholen",
          then: "wenn Sie diese Woche zum Abholen und für ein kurzes Gespräch mit der Apothekerin oder dem Apotheker vorbeikommen",
          ask: "diese Woche zum Abholen und für ein kurzes Gespräch mit der Apothekerin oder dem Apotheker vorbeikommen",
        },
        ack: "Danke. Wir erwarten Sie diese Woche, und die Apothekerin oder der Apotheker bespricht es mit Ihnen.",
      },
      { key: "2", ...CALLBACK_DE },
    ],
  },
  see_doctor: {
    body: "Ihr Dauermedikament ist von einem längeren Lieferengpass betroffen. Bitte vereinbaren Sie einen Termin bei Ihrer Ärztin oder Ihrem Arzt, um ein neues Rezept zu besprechen. Wir haben für Ihre Ärztin oder Ihren Arzt eine Notiz mit den offiziellen Informationen vorbereitet, und Sie können sie in der Apotheke abholen.",
    options: [
      { key: "1", ...CALLBACK_DE },
      {
        key: "2",
        action: "remind",
        meaning: "Wants a reminder in a week",
        offer: { say: "erinnern", then: "wenn wir Sie in einer Woche erinnern sollen", ask: "in einer Woche eine Erinnerung erhalten" },
        ack: "Danke. Wir erinnern Sie in einer Woche.",
      },
    ],
  },
  back_in_stock: {
    body: "Gute Nachricht: Ihr Dauermedikament ist wieder an Lager, und Ihre Packung liegt für Sie bereit.",
    options: [
      {
        key: "1",
        action: "pickup",
        meaning: "Reserved, pickup this week",
        offer: { say: "abholen", then: "wenn Sie die Packung diese Woche abholen", ask: "die Packung diese Woche abholen" },
        ack: "Danke. Ihre Packung liegt diese Woche für Sie bereit.",
      },
    ],
  },
};

const DEFS: Record<PatientLang, Record<Script, ScriptDef>> = { en: EN_DEFS, de: DE_DEFS };
const CALLBACKS: Record<PatientLang, Omit<Option, "key">> = { en: CALLBACK, de: CALLBACK_DE };

/** The fixed sentences around the scripts, per language. */
const TEXT: Record<
  PatientLang,
  {
    hello: (pharmacy: string) => string;
    question: (asks: readonly string[]) => string;
    voiceEnd: string;
    reply: (key: string, then: string) => string;
    textEnd: string;
    voicemail: (pharmacy: string) => string;
    frontDesk: (pharmacy: string) => string;
    handoff: string;
    stopped: (pharmacy: string) => string;
    /** Sent by the server, never written by the model, before the medicine is named (identityConfirmed). */
    identity: string;
    /** The same question as the voice agent says it on a call, word for word (ARC-72, ARC-81). */
    identityCall: string;
  }
> = {
  en: {
    hello: (p) => `Hello, this is the AI assistant of ${p}.`,
    question: (asks) => (asks.length > 1 ? `Would you like to ${asks.slice(0, -1).join(", ")}, or ${asks.at(-1)}?` : `Would you like to ${asks[0]}?`),
    voiceEnd: "Just tell me, or ask me anything.",
    reply: (key, then) => `Reply ${key} ${then}.`,
    textEnd: "You can also ask me a question, or reply STOP to end these messages.",
    voicemail: (p) => `This is an automated message from ${p}. Please call the pharmacy when you have a moment. Thank you.`,
    frontDesk: (p) =>
      `Hello, this is the AI assistant of ${p}. I can check whether a medicine is in stock, tell you our opening hours, or ask the pharmacist to call you back. How can I help?`,
    handoff: "I can't help with that here, but our pharmacist can. Would you like the pharmacist to call you back?",
    stopped: (p) => `You won't get these messages from ${p} any more. You're always welcome at the pharmacy.`,
    identity: "Before I say more: are you the person this message is for? Please answer yes or no.",
    // English calls have always used the message's wording; it stays so the English agent is unchanged.
    identityCall: "Before I say more: are you the person this message is for? Please answer yes or no.",
  },
  de: {
    // A pharmacy's name may be masculine, feminine or plural ("der Bahnhof Apotheke" is wrong), so the article
    // goes with "Ihrer Apotheke" and the name follows as an apposition (ARC-135).
    hello: (p) => `Guten Tag, hier ist der KI-Assistent Ihrer Apotheke, ${p}.`,
    question: (asks) => (asks.length > 1 ? `Möchten Sie ${asks.slice(0, -1).join(", ")} oder ${asks.at(-1)}?` : `Möchten Sie ${asks[0]}?`),
    voiceEnd: "Sagen Sie es mir einfach, oder fragen Sie mich etwas.",
    reply: (key, then) => `Antworten Sie mit ${key}, ${then}.`,
    textEnd: "Sie können mir auch eine Frage stellen oder mit STOP antworten, wenn Sie keine solchen Nachrichten mehr möchten.",
    voicemail: (p) => `Dies ist eine automatische Nachricht von ${p}. Bitte rufen Sie die Apotheke an, wenn Sie einen Moment Zeit haben. Danke.`,
    frontDesk: (p) =>
      `Guten Tag, hier ist der KI-Assistent von ${p}. Ich kann nachsehen, ob ein Medikament an Lager ist, Ihnen unsere Öffnungszeiten nennen oder die Apothekerin oder den Apotheker um einen Rückruf bitten. Wie kann ich helfen?`,
    handoff: "Dabei kann ich Ihnen hier nicht helfen, aber unsere Apothekerin oder unser Apotheker kann es. Möchten Sie, dass die Apothekerin oder der Apotheker Sie zurückruft?",
    stopped: (p) => `Sie erhalten von ${p} keine solchen Nachrichten mehr. In der Apotheke sind Sie jederzeit willkommen.`,
    // DRAFT, like every German line in this file: for a pharmacist and a native speaker to check (ARC-66).
    identity: "Bevor ich mehr sage: Sind Sie die Person, für die diese Nachricht bestimmt ist? Bitte antworten Sie mit Ja oder Nein.",
    // DRAFT (ARC-81): on a call it is a call, not a message.
    identityCall: "Bevor ich mehr sage: Sind Sie die Person, für die dieser Anruf bestimmt ist? Bitte antworten Sie mit Ja oder Nein.",
  },
};

export function optionsFor(script: Script, lang: PatientLang = "en"): readonly Option[] {
  return DEFS[lang][script].options;
}

export function optionByKey(script: Script, key: string, lang: PatientLang = "en"): Option | undefined {
  return DEFS[lang][script].options.find((o) => o.key === key);
}

/**
 * The option that records `action` in this script. A call back from the pharmacist
 * can always be asked for, even where the script does not offer it as a key.
 */
export function optionByAction(
  script: Script,
  action: Action,
  lang: PatientLang = "en",
): { key: string; meaning: string; ack: string } | undefined {
  const offered = DEFS[lang][script].options.find((o) => o.action === action);
  if (offered) return offered;
  const cb = CALLBACKS[lang];
  return action === "callback" ? { key: "callback", meaning: cb.meaning, ack: cb.ack } : undefined;
}

/**
 * The scripted first message. The AI says it is an AI in the first sentence (EU AI Act Art. 50).
 * `body` replaces the script's body sentence: the Swiss path words it from the BWL status (ch-briefing.ts);
 * the options stay the script's.
 */
export function opener(script: Script, channel: Channel, pharmacyName: string, lang: PatientLang = "en", body?: string): string {
  const def = DEFS[lang][script];
  const t = TEXT[lang];
  const hello = t.hello(pharmacyName);
  const text = body || def.body;
  if (channel === "voice") {
    // Spoken, not a keypad menu: the patient just answers. Keys still work (see optionsBrief).
    return [hello, text, t.question(def.options.map((o) => o.offer.ask)), t.voiceEnd].join(" ");
  }
  const offers = def.options.map((o) => t.reply(o.key, o.offer.then));
  return [hello, text, ...offers, t.textEnd].join(" ");
}

/**
 * The agent's instructions for the choices it may record, one line per option.
 * The instruction is English (the system prompt is); the sentence to say is in `lang`.
 */
export function optionsBrief(script: Script, lang: PatientLang = "en"): string {
  const said = DEFS[lang][script].options;
  return EN_DEFS[script].options
    .map((o, i) => `- they want to ${o.offer.ask} (in any words, or by pressing ${o.key}): call the ${TOOL_FOR_ACTION[o.action]} tool, then say: "${said[i].ack}"`)
    .join("\n");
}

export const TOOL_FOR_ACTION: Record<Action, string> = {
  pickup: "confirm_pickup",
  callback: "request_callback",
  remind: "remind_later",
};

/** Left on voicemail. It says who called and nothing else. */
export function voicemailMessage(pharmacyName: string, lang: PatientLang = "en"): string {
  return TEXT[lang].voicemail(pharmacyName);
}

/** What the inbound line says first. */
export function frontDeskOpener(pharmacyName: string, lang: PatientLang = "en"): string {
  return TEXT[lang].frontDesk(pharmacyName);
}

/**
 * What a call's variables hold when the pharmacy has nothing on file, and what an
 * unknown number hears. The voice agent reads them, so they are in the agent's language.
 * German: DRAFT (ARC-81).
 */
export const CALL_PLACEHOLDERS: Record<
  PatientLang,
  { pharmacy: string; nothingOnFile: string; notOnFile: string; notInService: string; headsUpOpener: string; frontDeskOpener: string; callbackOnly: string; voicemail: string }
> = {
  en: {
    pharmacy: "the pharmacy",
    nothingOnFile: "Nothing is on file.",
    notOnFile: "not on file",
    notInService: "Hello. This number is not in service at the moment. Goodbye.",
    headsUpOpener: "Hello, this is the AI assistant of the pharmacy.",
    frontDeskOpener: "Hello, this is the AI assistant of the pharmacy. How can I help?",
    callbackOnly: "- request_callback if they would like the pharmacist to call them back",
    voicemail: "This is an automated message from the pharmacy. Please call the pharmacy when you have a moment. Thank you.",
  },
  de: {
    pharmacy: "die Apotheke",
    nothingOnFile: "Es ist nichts hinterlegt.",
    notOnFile: "nicht hinterlegt",
    notInService: "Guten Tag. Diese Nummer ist im Moment nicht in Betrieb. Auf Wiederhören.",
    headsUpOpener: "Guten Tag, hier ist der KI-Assistent der Apotheke.",
    frontDeskOpener: "Guten Tag, hier ist der KI-Assistent der Apotheke. Wie kann ich helfen?",
    callbackOnly: "- request_callback, wenn die Person von der Apothekerin oder dem Apotheker zurückgerufen werden möchte",
    voicemail: "Dies ist eine automatische Nachricht Ihrer Apotheke. Bitte rufen Sie die Apotheke an, wenn Sie einen Moment Zeit haben. Danke.",
  },
};

/** Used when a reply fails rule R13, and whenever the agent has nothing safe to say. */
export const HANDOFF = TEXT.en.handoff;

/** HANDOFF in the conversation's language. */
export function handoff(lang: PatientLang = "en"): string {
  return TEXT[lang].handoff;
}

/** Said once a patient replies STOP: the opt-in is gone. */
export function stoppedMessage(pharmacyName: string, lang: PatientLang = "en"): string {
  return TEXT[lang].stopped(pharmacyName);
}

/** The first sentence put before an agent reply when someone wrote to the pharmacy first. */
export function aiIntro(pharmacyName: string, lang: PatientLang = "en"): string {
  return lang === "en" ? `Hi, this is the AI assistant of ${pharmacyName}.` : TEXT[lang].hello(pharmacyName);
}

/** True when the text says it is an AI: "AI" in English, "KI" in German. */
export function saysAI(text: string): boolean {
  return /\b(?:AI|KI)\b/.test(text);
}

/**
 * Which script a Heads-up uses, from the ladder step that found a way forward.
 * Step 1 = same medicine in another pack, 2 = same active ingredient in another form,
 * 4 (or nothing) = only a new prescription helps. See the concept's ladder table.
 */
export function pickScript(input: { shortageActive: boolean; ladderStep: number | null }): Script {
  if (!input.shortageActive) return "back_in_stock";
  if (input.ladderStep === 1) return "set_aside";
  if (input.ladderStep === 2) return "solution_ready";
  return "see_doctor";
}

/**
 * The fixed question that comes before a medicine is named in a Heads-up. On WhatsApp the
 * server sends it, not the model; on a call the voice agent says it word for word.
 */
export function identityQuestion(lang: PatientLang = "en", channel: Channel = "whatsapp"): string {
  return channel === "voice" ? TEXT[lang].identityCall : TEXT[lang].identity;
}

// What a plain "yes, that's me" may look like. The whole message has to be one of these
// shapes: an optional yes, then up to two short statements about the speaker themself,
// then an optional thanks. Nothing else may be in it, so a third person ("the customer is
// here", "I'm his wife"), a question ("is that me"), a "but", a name or a pasted note fails.
// A doubtful answer is not a yes: the patient is asked again (ARC-72).
// The German forms are a DRAFT for a native speaker to check (ARC-66, ARC-72).
const YES = String.raw`(?:yes|yeah|yep|yup|yea|correct|that's correct|that is correct|that's right|that is right|right|sure|of course|indeed|absolutely|ja|jawohl|jep|genau|richtig|stimmt|korrekt|klar|natürlich|selbstverständlich|freilich)`;
const SELF = String.raw`(?:(?:the )?customer|(?:the )?patient|the person(?: (?:this|the) (?:message|call) is for)?|the one)`;
const SELF_DE = String.raw`(?:die kundin|der kunde|die patientin|der patient|die person|die betroffene|der betroffene)`;
const ME = String.raw`(?:(?:it|that|this)(?:'s| is|s) me(?: speaking)?|speaking|i(?:'m| am|m)(?: ${SELF})?(?: myself)?|me myself|myself|(?:das|die|der) bin ich(?: selbst| selber)?|ich bin(?:'s|s| es)(?: selbst| selber)?|bin ich(?: selbst| selber)?|ich bin (?:selbst |selber )?${SELF_DE}(?: selbst| selber)?|ich selbst|ich selber|am apparat|persönlich|selbst|selber)`;
const THANKS = String.raw`(?:thanks|thank you|danke|danke schön|gerne|gern)`;
const PLAIN_YES = new RegExp(String.raw`^(?:(?:${YES})(?: ${YES})?(?: ${ME}){0,2}|${ME}(?: ${ME})?)(?: ${THANKS})?$`, "u");

/**
 * True when a patient message (a WhatsApp text, or what speech recognition heard on a
 * call) is a plain "yes, that's me": at most 80 characters, no question mark, bracket,
 * colon, digit or other sign, and nothing but the shapes above.
 */
export function isIdentityYes(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[‘’]/g, "'");
  if (!t || t.length > 80) return false;
  // Letters, spaces and . , ! ' - only: a question mark, a bracket, a colon, a digit or "=" ends it.
  if (/[^\p{L}\s.,!'-]/u.test(t)) return false;
  const words = t.replace(/[.,!-]+/gu, " ").replace(/\s+/gu, " ").trim();
  return PLAIN_YES.test(words);
}

/** Lowercase letters and digits only, "ß" as "ss", for comparing what a voice agent said with our sentence. */
const bare = (text: string) => text.toLowerCase().replace(/ß/g, "ss").replace(/\[[^\]]*\]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * A German answer on a call as speech recognition writes it, brought to the form
 * isIdentityYes reads: hesitation sounds ("äh", "ähm") dropped, a leading "also"
 * dropped, "jawoll" as "jawohl", "ganz genau" as "genau". Nothing is added, so it can
 * only turn a plain yes with fillers into a plain yes; a "nein", a "but", a third person
 * or a question still fails (ARC-81). A greeting ("hallo", "grüezi") is not dropped:
 * "hallo, ja" is someone who has just picked up, not an answer to the question (ARC-133).
 * Used only after the German question, so English calls read exactly as before.
 * DRAFT for a native speaker, like the German yes-forms above.
 */
export function spokenGerman(text: string): string {
  return text
    .replace(/(^|[\s,.!])(?:äh|ähm|öh|öhm|ehm|hm)(?=$|[\s,.!])/giu, "$1")
    .replace(/^[\s,.!]*(?:also[\s,.!]+)+/iu, "")
    .replace(/(?<!\p{L})jawoll(?!\p{L})/giu, "jawohl")
    .replace(/(?<!\p{L})ganz genau(?!\p{L})/giu, "genau")
    .replace(/\s*,(?:\s*,)+/g, ",")
    .replace(/^[\s,.!]+/u, "")
    .trim();
}

/**
 * Has the patient confirmed who they are? Decided from the conversation's own turns:
 * the scripted identity question (in any language), followed directly by a patient
 * message that isIdentityYes accepts. Nothing a model passes as an argument counts.
 *
 * `asked` says what counts as asking. On WhatsApp the server sends the question itself,
 * so the turn must be exactly our sentence. On a call the voice agent speaks it, and the
 * transcript has the agent's words (perhaps with a tone tag such as "[warmly]"), so the
 * turn must end with our sentence word for word. Ending, not containing: a yes after
 * "… Or would you rather have the pharmacist call you back?", or after the question quoted
 * in a longer turn, answers something else (ARC-133).
 */
export function identityConfirmed(
  turns: readonly { role: "user" | "assistant"; text: string }[],
  asked: "exact" | "spoken" = "exact",
): boolean {
  const questions = PATIENT_LANGS.map((l) => TEXT[l].identity);
  if (asked === "exact") {
    return turns.some((t, i) => t.role === "assistant" && questions.includes(t.text) && turns[i + 1]?.role === "user" && isIdentityYes(turns[i + 1].text));
  }
  // Spoken: our sentence (the message's or the call's wording, any language) at the end of the agent's turn.
  const spoken = PATIENT_LANGS.flatMap((l) => [TEXT[l].identity, TEXT[l].identityCall].map((q) => ({ lang: l, q: ` ${bare(q)}` })));
  const askedIn = (text: string) => spoken.find(({ q }) => ` ${bare(text)}`.endsWith(q))?.lang;
  return turns.some((t, i) => {
    const lang = t.role === "assistant" ? askedIn(t.text) : undefined;
    const answer = turns[i + 1];
    if (!lang || answer?.role !== "user") return false;
    return isIdentityYes(lang === "de" ? spokenGerman(answer.text) : answer.text);
  });
}
