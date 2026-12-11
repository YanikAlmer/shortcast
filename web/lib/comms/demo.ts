// Demo mode for patient contact: the whole Heads-up runs (rules R12, the heads_up row, the credit spent once and given
// back if the contact fails), but nothing leaves the building. Used for a contact when the number is a fictional one
// that no real person can hold (so no real consent can exist for it): the UK regulator's drama range
// +44 7700 900000–900999, or a North American 555-0100–0199 number.
// A real number on a server without the channel's provider settings is not a demo: nothing is sent, the contact
// fails and its credit is returned, so the pharmacy sees that the patient was not told (ARC-99).
// A properly configured server contacting a real number takes the real path, unchanged.

import { randomUUID } from "node:crypto";
import type { Providers } from "./providers";
import type { Channel } from "./scripts";

export const DEMO_REF = "demo:";

/** True for numbers set aside for fiction and tests, which never reach a person. */
export function isDemoNumber(phone: string): boolean {
  const n = phone.replace(/^whatsapp:/i, "").replace(/[^\d+]/g, "");
  return /^\+447700900\d{3}$/.test(n) || /^\+1\d{3}55501\d{2}$/.test(n);
}

/** Whether this server has what the channel needs to reach a real phone. */
export function channelConfigured(channel: Channel, env: Record<string, string | undefined> = process.env): boolean {
  const twilio = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN);
  if (channel === "whatsapp") return twilio;
  const agent = Boolean(env.ELEVENLABS_API_KEY && env.ELEVENLABS_HEADSUP_AGENT_ID);
  return agent && (Boolean(env.ELEVENLABS_PHONE_NUMBER_ID) || (twilio && Boolean(env.TWILIO_CALLER_ID) && Boolean(env.PUBLIC_BASE_URL)));
}

/** Why this contact runs as a demo, or null for a real contact. */
export function demoReason(phone: string, channel: Channel, env?: Record<string, string | undefined>): null | "number" | "settings" {
  if (isDemoNumber(phone)) return "number";
  return channelConfigured(channel, env) ? null : "settings";
}

/** Thrown instead of contacting a real number when this server lacks the channel's provider settings. */
export class NotConfiguredError extends Error {
  constructor(readonly channel: Channel) {
    super(`nothing was sent: this server has no ${channel === "voice" ? "call" : "WhatsApp"} provider settings`);
  }
}

function demoOrLive(to: string, channel: Channel, env: Record<string, string | undefined> | undefined, live: () => Promise<string>) {
  const why = demoReason(to, channel, env);
  if (why === "number") return Promise.resolve(demoRef());
  if (why === "settings") return Promise.reject(new NotConfiguredError(channel));
  return live();
}

/** The provider reference a demo contact gets instead of a call or message id. */
export const demoRef = () => `${DEMO_REF}${randomUUID()}`;
export const isDemoRef = (ref: string | null | undefined) => Boolean(ref?.startsWith(DEMO_REF));

/** A fictional number for a demo patient: the UK drama range, which no one can be called on. */
export const demoPhone = () => `+447700900${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;

/**
 * Wraps the real providers: a fictional number gets a demo reference and never reaches `live`; a real number on a
 * server without the channel's settings throws NotConfiguredError. Everything else passes through untouched.
 */
export function withDemo(live: Providers, env?: Record<string, string | undefined>): Providers {
  return {
    placeCall: (input) => demoOrLive(input.to, "voice", env, () => live.placeCall(input)),
    sendWhatsApp: (input) => demoOrLive(input.to, "whatsapp", env, () => live.sendWhatsApp(input)),
    forgetCall: async (id) => (isDemoRef(id) ? undefined : live.forgetCall(id)),
    callTranscript: async (id) => (isDemoRef(id) ? null : live.callTranscript(id)),
  };
}
