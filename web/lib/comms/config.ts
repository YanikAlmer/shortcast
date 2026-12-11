import { createHmac, timingSafeEqual } from "node:crypto";
import { PATIENT_LANGS, type Channel, type PatientLang } from "./scripts";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

export const config = {
  /** Public https origin of this app. Providers sign their webhooks against it. */
  get baseUrl() {
    return need("PUBLIC_BASE_URL").replace(/\/+$/, "");
  },
  get elevenLabsKey() {
    return need("ELEVENLABS_API_KEY");
  },
  get elevenLabsWebhookSecret() {
    return need("ELEVENLABS_WEBHOOK_SECRET");
  },
  get elevenLabsPhoneNumberId() {
    return need("ELEVENLABS_PHONE_NUMBER_ID");
  },
  get headsUpAgentId() {
    return need("ELEVENLABS_HEADSUP_AGENT_ID");
  },
  get frontDeskAgentId() {
    return need("ELEVENLABS_FRONTDESK_AGENT_ID");
  },
  /** True when ElevenLabs holds a phone number of ours. Without one, calls go out through Twilio showing `twilioCallerId`. */
  get hasVoiceNumber() {
    return Boolean(process.env.ELEVENLABS_PHONE_NUMBER_ID);
  },
  /** A caller ID verified in the Twilio console (Phone Numbers → Verified Caller IDs). Needs no number bought. */
  get twilioCallerId() {
    return normalizePhone(need("TWILIO_CALLER_ID"));
  },
  get twilioSid() {
    return need("TWILIO_ACCOUNT_SID");
  },
  get twilioToken() {
    return need("TWILIO_AUTH_TOKEN");
  },
  get whatsappConfigured() {
    return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
  },
  /** Claude model for WhatsApp replies. */
  get textModel() {
    return process.env.COMMS_MODEL || "claude-opus-5-5";
  },
  /**
   * The language patients are written to in (WhatsApp): the scripted first message,
   * the agent's replies and the fixed sentences around them. Set per deployment;
   * nothing guesses it from the patient's text or number. Default en.
   */
  get patientLang(): PatientLang {
    const v = (process.env.COMMS_LANG || "en").trim().toLowerCase();
    if (!(PATIENT_LANGS as readonly string[]).includes(v)) throw new Error(`COMMS_LANG must be one of ${PATIENT_LANGS.join(", ")}, not "${v}"`);
    return v as PatientLang;
  },
  /** The country the pharmacy is in, as the agent's instructions name it. Default Finland. */
  get pharmacyCountry() {
    return process.env.COMMS_COUNTRY?.trim() || "Finland";
  },
  /** R7: most Heads-up contacts one pharmacy may place in a day. */
  get dailyCap() {
    return Number(process.env.HEADS_UP_DAILY_CAP || 50);
  },
  /**
   * For rehearsing the demo: a fictional demo number (demo.ts) may get the same message again after a minute,
   * instead of once a day. A real number keeps "once per patient, script and day" whatever this says (ARC-99).
   */
  get demoRepeat() {
    return process.env.HEADS_UP_DEMO_REPEAT === "1";
  },
  /**
   * Most stock-line credits one pharmacy can be charged in an hour and in a day (ARC-96): what a
   * script that gets past the browser-call limits can cost. A pharmacy on the plan gets 100 credits
   * a month and real callers ask a few stock questions a day, so 12 an hour leaves room for a busy
   * hour and a demo rehearsal, and 40 a day keeps one bad night to under half a month's credits.
   * At the cap the agent offers the pharmacist's call back instead of a lookup.
   */
  get stockLineHourlyCap() {
    return Number(process.env.STOCK_LINE_HOURLY_CAP || 12);
  },
  get stockLineDailyCap() {
    return Number(process.env.STOCK_LINE_DAILY_CAP || 40);
  },
  /**
   * Dial codes a real patient number must start with (ARC-96): the pharmacy's own country, from
   * COMMS_COUNTRY, since the pharmacy table has no country. COMMS_DIAL_CODES ("+358,+41") overrides
   * it. Empty for a country not in DIAL_CODES: then nothing is restricted here.
   */
  get dialCodes(): string[] {
    const set = process.env.COMMS_DIAL_CODES?.trim();
    if (set) return set.split(",").map((c) => normalizePhone(c)).filter((c) => /^\+\d{1,4}$/.test(c));
    const code = DIAL_CODES[this.pharmacyCountry.toLowerCase()];
    return code ? [code] : [];
  },
};

const DIAL_CODES: Record<string, string> = { finland: "+358", suomi: "+358", switzerland: "+41", schweiz: "+41" };

/**
 * How many browser calls may be started (ARC-96). `/api/voice/web-call` is open to anyone with the
 * patient link, and every call costs us agent minutes and may cost the pharmacy a credit.
 * - One caller (one network address, all pharmacies): 8 in 10 minutes, 20 in an hour. A live demo is
 *   several calls in a few minutes from one laptop, and a team behind one Wi-Fi shares an address;
 *   a patient needs one or two.
 * - One pharmacy (all callers): 20 in 10 minutes, 40 in an hour. More than a counter's phone takes,
 *   and it bounds a script that changes its address on every request.
 * Counted from `conversation` rows, so a restart or a second server process changes nothing.
 */
export const WEB_CALL_LIMITS = {
  caller: [
    { max: 8, minutes: 10 },
    { max: 20, minutes: 60 },
  ],
  pharmacy: [
    { max: 20, minutes: 10 },
    { max: 40, minutes: 60 },
  ],
} as const;

/**
 * The patient language for one channel: COMMS_LANG for WhatsApp and calls alike (ARC-81).
 * The voice agents at ElevenLabs are built in that language by setup-voice.ts, so after
 * changing COMMS_LANG run `npm run setup:voice` again, or a German opener is followed
 * by an English agent.
 */
export function patientLangFor(channel: Channel): PatientLang {
  void channel;
  return config.patientLang;
}

function derive(purpose: string): Buffer {
  return createHmac("sha256", need("COMMS_SECRET")).update(purpose).digest();
}

/**
 * A caller's or patient's number as a keyed hash. It lets a WhatsApp reply find
 * its open conversation without the number being stored a second time.
 */
export function peerHash(phone: string): string {
  return createHmac("sha256", derive("peer")).update(normalizePhone(phone)).digest("hex");
}

export const WEB_CALLER = "web:";

/**
 * Who started a browser call, for the rate limit: a keyed hash of the network address and the UTC
 * day, stored in `conversation.peer_hash`. The address itself is never stored, and the hash cannot
 * be linked from one day to the next. The prefix sets it apart from a phone number's hash.
 */
export function webCallerKey(address: string, day: string): string {
  return WEB_CALLER + createHmac("sha256", derive("web-caller")).update(`${day}|${address}`).digest("hex");
}

/** The shared secret ElevenLabs sends in `x-agent-secret` on tool calls and the inbound-call webhook. */
export function agentToolsSecret(): string {
  return derive("agent-tools").toString("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "whatsapp:+358 40 123 4567" → "+358401234567" */
export function normalizePhone(value: string): string {
  return value.replace(/^whatsapp:/i, "").replace(/[^\d+]/g, "");
}
