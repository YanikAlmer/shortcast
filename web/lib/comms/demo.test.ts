import { describe, expect, it } from "vitest";
import { channelConfigured, demoPhone, demoReason, isDemoNumber, isDemoRef, NotConfiguredError, withDemo } from "./demo";
import type { Providers } from "./providers";

const configured = {
  ELEVENLABS_API_KEY: "k", ELEVENLABS_HEADSUP_AGENT_ID: "a", ELEVENLABS_PHONE_NUMBER_ID: "n",
  TWILIO_ACCOUNT_SID: "AC", TWILIO_AUTH_TOKEN: "t",
};

function recording() {
  const reached: string[] = [];
  const live: Providers = {
    placeCall: async ({ to }) => { reached.push(`call ${to}`); return "conv_1"; },
    sendWhatsApp: async ({ to }) => { reached.push(`text ${to}`); return "SM1"; },
    forgetCall: async (id) => { reached.push(`forget ${id}`); },
    callTranscript: async (id) => { reached.push(`transcript ${id}`); return []; },
  };
  return { live, reached };
}

describe("patient contact demo mode", () => {
  it("knows the fictional number ranges", () => {
    expect(isDemoNumber("+447700900123")).toBe(true);
    expect(isDemoNumber("whatsapp:+44 7700 900 999")).toBe(true);
    expect(isDemoNumber("+12025550142")).toBe(true);
    expect(isDemoNumber("+447700901123")).toBe(false);
    expect(isDemoNumber("+358401234567")).toBe(false);
    expect(isDemoNumber("+12025551234")).toBe(false);
    for (let i = 0; i < 20; i++) expect(isDemoNumber(demoPhone())).toBe(true);
  });

  it("is used for fictional numbers and when a channel has no provider settings", () => {
    expect(demoReason("+447700900123", "voice", configured)).toBe("number");
    expect(demoReason("+358401234567", "voice", configured)).toBeNull();
    expect(demoReason("+358401234567", "whatsapp", configured)).toBeNull();
    expect(demoReason("+358401234567", "voice", {})).toBe("settings");
    expect(demoReason("+358401234567", "whatsapp", { TWILIO_ACCOUNT_SID: "AC" })).toBe("settings");
    // Twilio dialling without an ElevenLabs number needs the caller ID and the public address for its status webhook.
    expect(channelConfigured("voice", { ...configured, ELEVENLABS_PHONE_NUMBER_ID: undefined })).toBe(false);
    expect(channelConfigured("voice", { ...configured, ELEVENLABS_PHONE_NUMBER_ID: undefined, TWILIO_CALLER_ID: "+41", PUBLIC_BASE_URL: "https://x" })).toBe(true);
  });

  it("never lets a demo contact reach the live services, and leaves real contacts alone", async () => {
    const { live, reached } = recording();
    const p = withDemo(live, configured);
    const call = await p.placeCall({ to: "+447700900123", variables: {} });
    const text = await p.sendWhatsApp({ from: "+358", to: "+12025550142", body: "hi" });
    await p.forgetCall(call);
    expect(isDemoRef(call) && isDemoRef(text)).toBe(true);
    expect(reached).toEqual([]);

    expect(await p.placeCall({ to: "+358401234567", variables: {} })).toBe("conv_1");
    expect(await p.sendWhatsApp({ from: "+358", to: "+358401234567", body: "hi" })).toBe("SM1");
    await p.forgetCall("conv_1");
    expect(reached).toEqual(["call +358401234567", "text +358401234567", "forget conv_1"]);
  });

  it("sends nothing to a real number on a server without provider settings, and says so instead of faking a demo", async () => {
    const { live, reached } = recording();
    const p = withDemo(live, {});
    await expect(p.placeCall({ to: "+358401234567", variables: {} })).rejects.toBeInstanceOf(NotConfiguredError);
    await expect(p.sendWhatsApp({ from: "+358", to: "+358401234567", body: "hi" })).rejects.toThrow(/nothing was sent/);
    // A fictional number stays a demo there too.
    expect(isDemoRef(await p.placeCall({ to: "+447700900123", variables: {} }))).toBe(true);
    expect(reached).toEqual([]);
  });
});
