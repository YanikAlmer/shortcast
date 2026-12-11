// ARC-81: what `npm run setup:voice` sends to ElevenLabs, captured with a fake client.
// Nothing reaches ElevenLabs, Twilio, Supabase or ../.env here.
//
// The English golden file (setup-voice.en.golden.json) was captured from the script as it
// was on main (0cffbba), before German was added: with COMMS_LANG unset the script must
// still send exactly that, byte for byte. ARC-133 regenerated it once, for one change only:
// the stop_calls tool, its place on the Heads-up agent and one sentence of its prompt.

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { method: string; args: unknown[] };
const calls: Call[] = [];
let finished: () => void = () => {};
/** Real clients built, database reads, writes to ../.env or .voice-setup.json. */
const touched = { clients: 0, dbReads: 0, fileWrites: 0 };

function recorder(method: string, result: (...args: unknown[]) => unknown) {
  return async (...args: unknown[]) => {
    calls.push({ method, args: JSON.parse(JSON.stringify(args)) });
    const out = result(...args);
    if (method === "settings.update") finished();
    return out;
  };
}

vi.mock("@elevenlabs/elevenlabs-js", () => ({
  ElevenLabsClient: class {
    constructor() {
      touched.clients++;
    }
    conversationalAi = {
      secrets: { create: recorder("secrets.create", () => ({ secretId: "secret_1" })), update: recorder("secrets.update", () => ({})) },
      tools: {
        create: recorder("tools.create", (req) => ({ id: `tool_${(req as { toolConfig: { name: string } }).toolConfig.name}` })),
        update: recorder("tools.update", () => ({})),
      },
      agents: {
        create: recorder("agents.create", (body) => ({ agentId: `agent_${(body as { name: string }).name.includes("Heads-up") ? "headsup" : "frontdesk"}` })),
        update: recorder("agents.update", () => ({})),
      },
      phoneNumbers: { create: recorder("phoneNumbers.create", () => ({ phoneNumberId: "pn_1" })), update: recorder("phoneNumbers.update", () => ({})), delete: recorder("phoneNumbers.delete", () => ({})) },
      settings: { update: recorder("settings.update", () => ({})) },
    };
    webhooks = {
      create: recorder("webhooks.create", () => ({ webhookId: "wh_1", webhookSecret: "whsec_test" })),
      delete: recorder("webhooks.delete", () => ({})),
    };
  },
}));
vi.mock("dotenv", () => ({ config: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({
  adminDb: () => ({
    from: () => (touched.dbReads++, { select: () => ({ limit: async () => ({ data: [{ pack: { product: { name: "Ketipinor Depot" } } }, { pack: { product: { name: "Burana" } } }], error: null }) }) }),
  }),
}));
// The script keeps its bookkeeping in .voice-setup.json and writes ids to ../.env: neither is touched here.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const ours = (p: unknown) => p === "../.env" || p === ".voice-setup.json";
  return {
    ...fs,
    existsSync: (p: string) => (ours(p) ? false : fs.existsSync(p)),
    writeFileSync: (p: string, ...rest: unknown[]) => {
      if (ours(p)) return void touched.fileWrites++;
      return (fs.writeFileSync as (...a: unknown[]) => void)(p, ...rest);
    },
  };
});

const ENV = {
  PUBLIC_BASE_URL: "https://shortcast.example",
  ELEVENLABS_API_KEY: "test-key",
  COMMS_SECRET: "test-secret",
  TWILIO_CALLER_ID: "+358401234567",
};
const CLEARED = ["COMMS_LANG", "COMMS_COUNTRY", "TWILIO_VOICE_NUMBER", "ELEVENLABS_VOICE_ID", "ELEVENLABS_LLM", "ELEVENLABS_TTS_MODEL"];

async function run(env: Record<string, string> = {}, opts?: { dryRun: boolean }): Promise<Call[]> {
  calls.length = 0;
  Object.assign(touched, { clients: 0, dbReads: 0, fileWrites: 0 });
  vi.resetModules();
  for (const k of CLEARED) vi.stubEnv(k, undefined as unknown as string);
  for (const [k, v] of Object.entries({ ...ENV, ...env })) vi.stubEnv(k, v);
  const done = new Promise<void>((resolve) => (finished = resolve));
  const mod = (await import("@/scripts/setup-voice")) as { main?: (o?: { dryRun: boolean }) => Promise<void> };
  if (mod.main) await mod.main(opts);
  else await done;
  return [...calls];
}

const golden = () => JSON.parse(readFileSync(new URL("./setup-voice.en.golden.json", import.meta.url), "utf8")) as Call[];

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("setup-voice with COMMS_LANG unset", () => {
  it("sends exactly what main sent", async () => {
    const sent = await run();
    if (process.env.WRITE_GOLDEN === "1") {
      const { writeFileSync } = await vi.importActual<typeof import("node:fs")>("node:fs");
      writeFileSync(new URL("./setup-voice.en.golden.json", import.meta.url), `${JSON.stringify(sent, null, 1)}\n`);
    }
    expect(sent).toEqual(golden());
  });
});

type Agent = {
  name: string;
  conversationConfig: {
    agent: { firstMessage: string; language: string; dynamicVariables: { dynamicVariablePlaceholders: Record<string, string> }; prompt: { prompt: string; llm: string; toolIds: string[] } };
    tts: Record<string, unknown>;
  };
};
const agents = (sent: Call[]) => sent.filter((c) => c.method === "agents.create").map((c) => c.args[0] as Agent);
const tools = (sent: Call[]) =>
  sent.filter((c) => c.method === "tools.create").map((c) => (c.args[0] as { toolConfig: { name: string; description: string; apiSchema: { requestBodySchema: { properties: Record<string, { description?: string }> } } } }).toolConfig);

describe("setup-voice with COMMS_LANG=de (ARC-81)", () => {
  it("builds both agents in German, from the same tools and settings", async () => {
    const de = await run({ COMMS_LANG: "de", COMMS_COUNTRY: "Switzerland" });
    const en = golden();
    // The same requests in the same order; only the texts differ.
    expect(de.map((c) => c.method)).toEqual(en.map((c) => c.method));
    for (const [d, e] of agents(de).map((a, i) => [a, agents(en)[i]] as const)) {
      expect(d.conversationConfig.agent.language).toBe("de");
      expect(e.conversationConfig.agent.language).toBe("en");
      expect(d.conversationConfig.agent.firstMessage).toBe("{{opener}}");
      expect(d.conversationConfig.tts).toEqual(e.conversationConfig.tts);
      expect(d.conversationConfig.agent.prompt.toolIds).toEqual(e.conversationConfig.agent.prompt.toolIds);
      expect(Object.keys(d.conversationConfig.agent.dynamicVariables.dynamicVariablePlaceholders)).toEqual(Object.keys(e.conversationConfig.agent.dynamicVariables.dynamicVariablePlaceholders));
      const prompt = d.conversationConfig.agent.prompt.prompt;
      expect(prompt).toMatch(/^Du bist der KI-Assistent von \{\{pharmacy_name\}\}, einer Apotheke in der Schweiz/);
      expect(prompt).toContain("Schweizer Hochdeutsch");
      expect(prompt).toContain("„Sie“");
      expect(prompt).not.toMatch(/ß/);
      expect(prompt).not.toMatch(/\bYou\b|\bpharmacist\b/);
      // The same template variables as the English prompt.
      expect(prompt.match(/\{\{\w+\}\}/g)).toEqual(e.conversationConfig.agent.prompt.prompt.match(/\{\{\w+\}\}/g));
      // The same rules: no dose, no advice, the pharmacist decides, never a fact no tool gave.
      expect(prompt).toContain("Dosierungen, Nebenwirkungen, Wechselwirkungen");
      expect(prompt).toContain("Nenne nie ein Medikament, eine Dosis, ein Datum oder einen Preis");
      const placeholders = Object.values(d.conversationConfig.agent.dynamicVariables.dynamicVariablePlaceholders).join(" ");
      expect(placeholders).not.toMatch(/ß|the pharmacy|on file/);
      expect(d.conversationConfig.agent.dynamicVariables.dynamicVariablePlaceholders.opener).toMatch(/^Guten Tag, hier ist der KI-Assistent/);
    }
    const [headsUp] = agents(de);
    expect(headsUp.conversationConfig.agent.prompt.prompt).toContain("Sag genau diese Frage, Wort für Wort");
    expect(headsUp.conversationConfig.agent.prompt.prompt).toContain("Stell diese Frage nicht in eigenen Worten");
    // Tool descriptions are German; the request bodies (what ElevenLabs fills in) are unchanged.
    for (const [d, e] of tools(de).map((t, i) => [t, tools(en)[i]] as const)) {
      expect(d.name).toBe(e.name);
      expect(d.description).not.toBe(e.description);
      expect(d.description).not.toMatch(/ß/);
      expect(Object.keys(d.apiSchema.requestBodySchema.properties)).toEqual(Object.keys(e.apiSchema.requestBodySchema.properties));
    }
  });

  it("says Finnland when no country is set", async () => {
    const [headsUp] = agents(await run({ COMMS_LANG: "de" }));
    expect(headsUp.conversationConfig.agent.prompt.prompt).toContain("einer Apotheke in Finnland");
  });
});

describe("setup-voice in English, ARC-133", () => {
  it("names the country from COMMS_COUNTRY, not always Finland", async () => {
    for (const agent of agents(await run({ COMMS_COUNTRY: "Switzerland" }))) {
      expect(agent.conversationConfig.agent.prompt.prompt).toMatch(/^You are the AI assistant of \{\{pharmacy_name\}\}, a community pharmacy in Switzerland, /);
      expect(agent.conversationConfig.agent.prompt.prompt).not.toContain("Finland");
    }
  });

  it("gives stop_calls to the Heads-up agent only, in both languages", async () => {
    for (const lang of ["en", "de"]) {
      const [headsUp, frontDesk] = agents(await run({ COMMS_LANG: lang }));
      expect(headsUp.conversationConfig.agent.prompt.toolIds).toContain("tool_stop_calls");
      expect(headsUp.conversationConfig.agent.prompt.prompt).toContain("stop_calls");
      expect(frontDesk.conversationConfig.agent.prompt.toolIds).not.toContain("tool_stop_calls");
    }
  });
});

describe("setup-voice --dry-run", () => {
  it("prints every request and sends, reads and writes nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    vi.stubEnv("COMMS_SECRET", "");
    const sent = await run({ COMMS_LANG: "de", ELEVENLABS_API_KEY: "", COMMS_SECRET: "" }, { dryRun: true });
    expect(sent).toEqual([]); // no request went through a client
    expect(touched).toEqual({ clients: 0, dbReads: 0, fileWrites: 0 });
    const printed = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(printed).toContain("=== agents.create");
    expect(printed).toContain('"language": "de"');
    expect(printed).toContain("Dry run (de)");
    expect(printed).not.toMatch(/[0-9a-f]{64}/); // no derived secret
  });
});

