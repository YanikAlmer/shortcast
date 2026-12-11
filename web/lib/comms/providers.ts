// The two outside services: ElevenLabs Agents runs the calls; Twilio carries WhatsApp
// messages and the phone line. With a Twilio number imported into ElevenLabs, ElevenLabs
// dials and answers on it. Without one, Twilio dials showing a verified caller ID and
// hands the audio to ElevenLabs (register-call), and callers use the browser call. Everything else in lib/comms
// talks to them through `Providers`, so tests can swap in fakes.

import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import twilio from "twilio";
import { config, normalizePhone } from "./config";
import { withDemo } from "./demo";
import type { Turn } from "./tools";

export type Providers = {
  /**
   * Starts a phone call. `variables` fill the agent's first message and prompt, and must
   * include `call_ref` (our conversation id). Returns the ElevenLabs conversation id, or the
   * Twilio call sid when Twilio dials; `call_ref` later links the sid to the conversation.
   */
  placeCall(input: { to: string; variables: Record<string, string> }): Promise<string>;
  /** Sends one WhatsApp message. Returns the Twilio message sid. */
  sendWhatsApp(input: { from: string; to: string; body: string }): Promise<string>;
  /** Removes a finished call's transcript and audio at ElevenLabs. */
  forgetCall(conversationId: string): Promise<void>;
  /**
   * What has been said on a running call so far, from ElevenLabs: the agent's and the
   * caller's words, in order, without tool-only turns and without backchannels ("mhm").
   * Read for the identity check (ARC-72), never stored.
   */
  callTranscript(conversationId: string): Promise<Turn[] | null>;
};

let eleven: ElevenLabsClient | undefined;

export function elevenLabs(): ElevenLabsClient {
  eleven ??= new ElevenLabsClient({ apiKey: config.elevenLabsKey });
  return eleven;
}

const live: Providers = {
  async placeCall({ to, variables }) {
    if (!config.hasVoiceNumber) {
      const from = config.twilioCallerId;
      if (normalizePhone(to) === from) throw new Error("TWILIO_CALLER_ID cannot call itself; ElevenLabs refuses equal to and from numbers");
      const twiml = await elevenLabs().conversationalAi.twilio.registerCall({
        agentId: config.headsUpAgentId,
        fromNumber: from,
        toNumber: normalizePhone(to),
        direction: "outbound",
        conversationInitiationClientData: { dynamicVariables: variables },
      });
      const call = await twilio(config.twilioSid, config.twilioToken).calls.create({
        from,
        to: normalizePhone(to),
        twiml,
        // Busy, no answer or failed never reach ElevenLabs, so Twilio tells us (see handleTwilioCallStatus).
        statusCallback: `${config.baseUrl}/api/webhooks/voice/twilio-status`,
        statusCallbackEvent: ["completed"],
      });
      return call.sid;
    }
    const res = await elevenLabs().conversationalAi.twilio.outboundCall({
      agentId: config.headsUpAgentId,
      agentPhoneNumberId: config.elevenLabsPhoneNumberId,
      toNumber: normalizePhone(to),
      conversationInitiationClientData: { dynamicVariables: variables },
    });
    if (!res.success || !res.conversationId) throw new Error(`ElevenLabs did not place the call: ${res.message}`);
    return res.conversationId;
  },

  async sendWhatsApp({ from, to, body }) {
    const message = await twilio(config.twilioSid, config.twilioToken).messages.create({
      from: `whatsapp:${normalizePhone(from)}`,
      to: `whatsapp:${normalizePhone(to)}`,
      body,
    });
    return message.sid;
  },

  async forgetCall(conversationId) {
    await elevenLabs().conversationalAi.conversations.delete(conversationId);
  },

  async callTranscript(conversationId) {
    const conversation = await elevenLabs().conversationalAi.conversations.get(conversationId);
    return conversation.transcript.flatMap((t): Turn[] => {
      const text = t.message?.trim();
      if (!text || t.ignoredAsBackchannel) return [];
      return [{ role: t.role === "agent" ? "assistant" : "user", text }];
    });
  },
};

/** What the app uses: the live services, except for demo contacts (fictional numbers, or no provider settings), see demo.ts. */
export const providers: Providers = withDemo(live);

/** Checks Twilio's `X-Twilio-Signature` for a form-encoded webhook sent to `url`. */
export function validTwilioSignature(signature: string | null, url: string, params: Record<string, string>): boolean {
  return Boolean(signature) && twilio.validateRequest(config.twilioToken, signature!, url, params);
}

/** Checks the `ElevenLabs-Signature` header and returns the parsed event, or throws. */
export async function verifiedVoiceEvent(rawBody: string, signature: string | null): Promise<Record<string, unknown>> {
  return elevenLabs().webhooks.constructEvent(rawBody, signature ?? "", config.elevenLabsWebhookSecret);
}
