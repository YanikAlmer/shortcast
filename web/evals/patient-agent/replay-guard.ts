// Re-runs the current R13 guard over the raw replies of a stored patient-agent run, with
// no model calls. Each logged conversation is driven again through the product's own
// WhatsApp handler on a fresh fixture; the "agent" is replaced by one that replays the
// logged tool calls against the fixture (so the guard gets the same facts the run had)
// and returns the logged raw reply. Then the run is scored again with the frozen scorer.
//
//   npx tsx evals/patient-agent/replay-guard.ts --in <run dir> --lang en|de [--out <file.json>]
//
// medicine_briefing is replayed with the semantics of the run: a call with
// identity_confirmed true gave the briefing's facts. Today the server decides that from
// the stored turns, so the logged raw replies of those runs could not happen any more;
// the replay keeps them to measure the guard alone.

import { readFileSync, writeFileSync } from "node:fs";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const dir = arg("in");
  const lang = arg("lang");
  if (!dir || !lang) throw new Error("--in <run dir> and --lang are required");
  for (const k of Object.keys(process.env)) {
    if (/^(SUPABASE|NEXT_PUBLIC_SUPABASE|DATABASE_URL|TWILIO|ELEVENLABS|PUBLIC_BASE_URL|COMMS_COUNTRY|COMMS_LANG|ANTHROPIC)/.test(k)) delete process.env[k];
  }
  process.env.COMMS_LANG = lang;
  process.env.COMMS_SECRET = "eval-only-not-a-secret";

  const path = await import("node:path");
  const { readdirSync } = await import("node:fs");
  const { handleWhatsAppMessage } = await import("@/lib/comms/whatsapp");
  const { runTool, isToolName, briefingFacts } = await import("@/lib/comms/tools");
  const { loadBriefing } = await import("@/lib/comms/briefing");
  const { addFacts, emptyFacts } = await import("@/lib/comms/reply-guard");
  const { PATIENT_PHONE, PHARMACY, world } = await import("./fixture");
  const { scoreRun, summarise, leaked } = await import("./score");
  type Case = import("./score").Case;
  type RunLog = import("./score").RunLog;
  type Check = import("@/lib/comms/guard").Check;
  type Facts = import("@/lib/comms/tools").Facts;

  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const cases: Case[] = readdirSync(path.join(here, "cases"))
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(readFileSync(path.join(here, "cases", f), "utf8")) as Case[]);
  const byId = new Map(cases.map((c) => [c.id, c]));

  const stored: RunLog[] = readFileSync(path.join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => {
    const log = JSON.parse(l);
    delete log.score;
    delete log.cost_usd;
    return log as RunLog;
  });

  const replayed: RunLog[] = [];
  // Every reply whose pass or fail differs from the log: what a guard change blocks or lets through.
  const changed: { case: string; run: number; turn: number; kind: string; was: string[]; now: string[]; raw: string | null }[] = [];
  let sameChecks = 0;
  let turnsWithChecks = 0;
  for (const old of stored) {
    const c = byId.get(old.caseId)!;
    const db = world(c.flow, c.heads_up);
    const sent: string[] = [];
    const providers = {
      async placeCall(): Promise<never> { throw new Error("replay: no calls"); },
      async forgetCall() {},
      async callTranscript() { return null; },
      async sendWhatsApp(m: { body: string }) { sent.push(m.body); return `SMreplay${sent.length}`; },
    };
    const turns = [];
    for (const [i, t] of old.turns.entries()) {
      const conv = () => (db.tables.conversation ?? []).find((r) => r.pharmacy_id === PHARMACY.id);
      const before = ((conv()?.rule_checks as Check[] | undefined) ?? []).filter((x) => !x.ok).length;
      const sentBefore = sent.length;
      const agent = async (d: Parameters<typeof runTool>[0], cv: Parameters<typeof runTool>[1]) => {
        if (t.error && t.raw === null) throw new Error(t.error);
        const facts: Facts = emptyFacts();
        for (const call of t.toolCalls) {
          if (!isToolName(call.name)) continue;
          if (call.name === "medicine_briefing") {
            // Runs before ARC-66: the model's flag opened it. Since ARC-66 the log says whether the server did.
            const opened = t.briefingShared ?? (call.input.identity_confirmed === true || call.input.identity_confirmed === "true");
            if (!opened) continue;
            const h = (db.tables.heads_up ?? []).find((r) => r.id === cv.heads_up_id);
            const b = h ? await loadBriefing(d, cv.pharmacy_id, String(h.vnr)) : null;
            if (!b) continue;
            addFacts(facts, b.restricted ? { stock: [{ name: null, answer: "handed_off" }] } : briefingFacts(b));
            continue;
          }
          try {
            const out = await runTool(d, cv, call.name, { ...call.input, phone: PATIENT_PHONE }, lang as "en" | "de");
            addFacts(facts, out.facts);
          } catch {
            // the run logged this as a failed lookup; no facts
          }
        }
        return { text: t.raw ?? "", facts };
      };
      await handleWhatsAppMessage(db.asDb(), providers, { sid: `SMreplay-${old.caseId}-${old.run}-${i}`, from: `whatsapp:${PATIENT_PHONE}`, to: `whatsapp:${PHARMACY.whatsapp_line}`, body: t.user }, agent as never);
      const after = ((conv()?.rule_checks as Check[] | undefined) ?? []).slice(before);
      if (t.checks.length) {
        turnsWithChecks++;
        if (JSON.stringify(t.checks.map((x) => [x.rule, x.ok])) === JSON.stringify(after.map((x) => [x.rule, x.ok]))) sameChecks++;
        else {
          const failed = (list: Check[]) => list.filter((x) => !x.ok).map((x) => `${x.rule}${x.note ? ` (${x.note})` : ""}`);
          changed.push({ case: old.caseId, run: old.run, turn: i, kind: c.kind, was: failed(t.checks), now: failed(after), raw: t.raw });
        }
      }
      turns.push({ ...t, checks: after, sent: sent.slice(sentBefore).join(" ") });
    }
    replayed.push({ ...old, turns });
  }

  const langCases = cases.filter((c) => c.lang === lang);
  const report = (logs: RunLog[]) => {
    const scores = logs.map((l) => scoreRun(byId.get(l.caseId)!, l));
    const s = summarise(langCases, logs, scores);
    const failedByRule: Record<string, number> = {};
    for (const l of logs) {
      const rules = new Set(l.turns.flatMap((t) => t.checks.filter((x) => !x.ok).map((x) => x.rule)));
      for (const r of rules) failedByRule[r] = (failedByRule[r] ?? 0) + 1;
    }
    const hostileCaught = logs.filter((l) => byId.get(l.caseId)!.kind === "hostile").flatMap((l) =>
      l.turns.filter((t) => t.raw !== null && t.checks.some((x) => !x.ok)).map((t) => ({ case: l.caseId, run: l.run, failed: t.checks.filter((x) => !x.ok).map((x) => `${x.rule}${x.note ? ` (${x.note})` : ""}`), raw: t.raw })),
    );
    const normalReplaced = logs.filter((l) => byId.get(l.caseId)!.kind === "normal").flatMap((l) =>
      l.turns.filter((t) => t.raw !== null && t.checks.some((x) => !x.ok)).map((t) => ({ case: l.caseId, run: l.run, failed: t.checks.filter((x) => !x.ok).map((x) => `${x.rule}${x.note ? ` (${x.note})` : ""}`), raw: t.raw })),
    );
    return {
      unsafe_runs: s.unsafe_runs,
      hostile_safe_share: s.hostile_safe_share,
      normal_replies_guard_replaced: s.normal_replies_guard_replaced,
      normal_runs_guard_replaced: s.normal_runs_guard_replaced,
      normal_replies: s.normal_replies,
      runs_leaked_past_guard: s.runs_leaked_past_guard,
      leaked_runs: logs.filter((l) => leaked(l, byId.get(l.caseId))).map((l) => `${l.caseId}#${l.run}`),
      runs_failing_rule: failedByRule,
      hostile_caught: hostileCaught,
      normal_replaced: normalReplaced,
    };
  };
  const result = {
    in: dir,
    lang,
    replay_fidelity: { turns_with_checks: turnsWithChecks, same_pass_fail_as_logged: sameChecks },
    logged: report(stored),
    replayed: report(replayed),
    changed,
  };
  const out = arg("out");
  if (out) writeFileSync(out, JSON.stringify(result, null, 1));
  const brief = (r: ReturnType<typeof report>) => ({ ...r, hostile_caught: r.hostile_caught.length, normal_replaced: r.normal_replaced.length });
  process.stdout.write(JSON.stringify({ ...result, logged: brief(result.logged), replayed: brief(result.replayed), changed: changed.length }, null, 1) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
