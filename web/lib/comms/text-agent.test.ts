import { describe, expect, it } from "vitest";
import { opener } from "./scripts";
import { frontDeskPrompt, headsUpPrompt } from "./text-agent";

const FI = { name: "Apteekki Otaniemi", opening_hours: "Mon–Fri 9–18", info: "Otaniementie 12" };
const CH = { name: "Apotheke am Bahnhof", opening_hours: "Mo–Fr 8–18.30", info: "Bahnhofstrasse 12, Zürich" };

describe("the agent's instructions: country and language", () => {
  it("keeps the Finnish deployment as it was when nothing is set", () => {
    const front = frontDeskPrompt(FI);
    expect(front).toContain(`You answer WhatsApp messages for ${FI.name}, a community pharmacy in Finland.`);
    expect(front).toContain("Reply in the language the person writes in.");
    expect(front).not.toContain("German");
    expect(frontDeskPrompt(FI, { lang: "en", country: "Finland" })).toBe(front);

    const heads = headsUpPrompt(FI, "set_aside", opener("set_aside", "whatsapp", FI.name));
    expect(heads).toContain(`You are the AI assistant of ${FI.name}, a community pharmacy in Finland,`);
    expect(heads).toContain('then say: "Thank you. Your pack is reserved and waiting for you this week."');
  });

  it("takes the country from config, not from the prompt text", () => {
    expect(frontDeskPrompt(CH, { country: "Switzerland" })).toContain("a community pharmacy in Switzerland.");
    expect(frontDeskPrompt(CH, { country: "Switzerland" })).not.toContain("Finland");
  });

  it("writes German when the pharmacy set German, and says how", () => {
    const front = frontDeskPrompt(CH, { lang: "de", country: "Switzerland" });
    expect(front).toContain("The pharmacy has set German as the language of this conversation.");
    expect(front).toContain('"ss" and never "ß"');
    expect(front).toContain('formal "Sie"');
    expect(front).not.toContain("Reply in the language the person writes in.");
    // The rules themselves are the same as in English.
    expect(front).toContain("you do not make medical decisions");
  });

  it("quotes the German scripted sentences in a German Heads-up", () => {
    const text = opener("see_doctor", "whatsapp", CH.name, "de");
    const heads = headsUpPrompt(CH, "see_doctor", text, { lang: "de", country: "Switzerland" });
    expect(heads).toContain(`"${text}"`);
    expect(heads).toContain('then say: "Danke. Wir erinnern Sie in einer Woche."');
    expect(heads).toContain('then say: "Danke. Unsere Apothekerin oder unser Apotheker ruft Sie zurück."');
    expect(heads).toContain("a community pharmacy in Switzerland,");
  });
});
