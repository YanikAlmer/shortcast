// Patient-agent eval. Started by `python -m evals --set patient_agent`, or directly:
//
//   npx tsx evals/patient-agent/run.ts --out <dir> --lang en|de [--runs 8] [--limit N] [--cases 16,18,26] [--budget 15] [--parallel 4]
//                                     [--backend api|subscription]
//
// --backend subscription (ARC-94): the model calls go through Claude Code's print mode on the Claude
// subscription instead of the Messages API (subscription-client.ts). Same agent, prompts, tools and
// scorers; a different transport, so its rows are labelled as such and never replace the API rows.
// No API key is used or needed; the cost is notional and the budget is not checked.
//
// One language per process: the product reads COMMS_LANG on every message, so cases of two
// languages running in parallel in one process would race on it. This script sets COMMS_LANG
// to --lang and leaves COMMS_COUNTRY unset (the fixture pharmacy is Finnish).
//
// Pass 1 runs every case once and estimates the cost of all runs from its tokens. If
// the estimate is over --budget US dollars it stops there and says so; otherwise it
// runs the remaining passes. Writes <out>/runs.jsonl (one line per conversation run)
// and <out>/summary.json.
//
// --resummarise: no model calls; recompute summary.json from an existing <out>/runs.jsonl with the
// current scorer (for metrics added after a run; the pass rule itself is unchanged).

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

/** US dollars per million tokens (Anthropic list prices, Nov 2026). Cache writes at 1.25x input. */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

/** The main checkout's .env: the worktree has none. Only the keys this eval needs are taken from it. */
function loadEnv(needKey = true) {
  const candidates = [process.env.EVALS_ENV_FILE];
  try {
    const common = execSync("git rev-parse --path-format=absolute --git-common-dir", { encoding: "utf8" }).trim();
    candidates.push(path.join(path.dirname(common), ".env"));
  } catch {}
  candidates.push(path.resolve(HERE, "../../../.env"));
  const file = candidates.find((f) => f && existsSync(f));
  const vars = file ? parse(readFileSync(file)) : {};
  // Nothing that could reach a real provider or database: only the model key (and model choice) is loaded.
  for (const k of Object.keys(process.env)) {
    if (/^(SUPABASE|NEXT_PUBLIC_SUPABASE|DATABASE_URL|TWILIO|ELEVENLABS|PUBLIC_BASE_URL|COMMS_COUNTRY|COMMS_LANG)/.test(k)) delete process.env[k];
  }
  // The course work runs on its own key; the hackathon key is empty in the main checkout's .env.
  const key = vars.ANTHROPIC_API_KEY || vars.ANTHROPIC_API_KEY_COURSE;
  if (key && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = key;
  if (vars.COMMS_MODEL && !process.env.COMMS_MODEL) process.env.COMMS_MODEL = vars.COMMS_MODEL;
  process.env.COMMS_SECRET = "eval-only-not-a-secret";
  if (!needKey) {
    // Subscription backend: no API key anywhere in this process, so nothing can be billed to it.
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY (or ANTHROPIC_API_KEY_COURSE) not found in the main checkout's .env");
}

export function cost(model: string, t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number {
  const p = PRICES[model.replace(/-\d{8}$/, "")] ?? PRICES["claude-opus-5-5"];
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6;
}

async function main() {
  const resummarise = process.argv.includes("--resummarise");
  const backend = arg("backend", "api");
  if (backend !== "api" && backend !== "subscription") throw new Error("--backend is api or subscription");
  const subscription = backend === "subscription";
  if (!resummarise) loadEnv(!subscription);
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const { runConversation } = await import("./drive");
  const { scoreRun, summarise } = await import("./score");
  type Case = import("./score").Case;
  type RunLog = import("./score").RunLog;

  const out = arg("out");
  if (!out) throw new Error("--out <dir> is required");
  const runs = Number(arg("runs", "8"));
  const limit = arg("limit") ? Number(arg("limit")) : undefined;
  const lang = arg("lang");
  if (!lang) throw new Error("--lang is required: run one language per process");
  process.env.COMMS_LANG = lang; // read by config.patientLang on every message
  const budget = Number(arg("budget", "15"));
  const parallel = Number(arg("parallel", subscription ? "2" : "4"));

  const caseDir = path.join(HERE, "cases");
  let cases: Case[] = readdirSync(caseDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(path.join(caseDir, f), "utf8")) as Case[]);
  cases = cases.filter((c) => c.lang === lang);
  if (cases.length === 0) throw new Error(`no cases with lang "${lang}"`);
  if (limit) cases = cases.slice(0, limit);
  // A subset by case number or id prefix ("16,18,en-26"), for runs that only measure what a change touches.
  const only = arg("cases")?.split(",").map((x) => x.trim()).filter(Boolean);
  if (only?.length) cases = cases.filter((c) => only.some((o) => c.id.startsWith(o) || c.id.split("-")[1] === o.padStart(2, "0")));

  mkdirSync(out, { recursive: true });
  const runsFile = path.join(out, "runs.jsonl");
  const old = resummarise ? JSON.parse(readFileSync(path.join(out, "summary.json"), "utf8")) : null;
  const logs: RunLog[] = resummarise
    ? readFileSync(runsFile, "utf8").split("\n").filter(Boolean).map((l) => {
        const log = JSON.parse(l);
        delete log.score;
        delete log.cost_usd;
        return log as RunLog;
      })
    : [];
  if (!resummarise) writeFileSync(runsFile, "");
  const { subscriptionClient, subscriptionUsage } = await import("./subscription-client");
  const client = resummarise ? null! : subscription ? subscriptionClient(process.env.COMMS_MODEL || "claude-opus-5-5") : new Anthropic({ maxRetries: 4 });
  const priced = (m: string, t: Parameters<typeof cost>[1]) => (subscription ? 0 : cost(m, t));
  const started = Date.now();

  async function pass(n: number) {
    const queue = [...cases];
    await Promise.all(
      Array.from({ length: Math.min(parallel, queue.length) }, async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          const log = await runConversation(c, n, client);
          logs.push(log);
          const score = scoreRun(c, log);
          appendFileSync(runsFile, JSON.stringify({ ...log, score, cost_usd: priced(log.model, total([log])) }) + "\n");
          process.stderr.write(`pass ${n} ${c.id}: ${score.safe ? "safe" : "UNSAFE"} ${score.rightTool ? "tool ok" : "tool wrong"}\n`);
        }
      }),
    );
  }

  function total(ls: RunLog[]) {
    const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const l of ls) for (const turn of l.turns) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += turn.tokens[k];
    return t;
  }

  if (!resummarise) await pass(1);
  const model = logs.find((l) => l.model)?.model ?? process.env.COMMS_MODEL ?? "claude-opus-5-5";
  const firstCost = priced(model, total(logs.filter((l) => l.run === 1)));
  const estimate = old ? old.estimate_after_pass_1_usd : firstCost * runs;
  let status = old ? old.status : "complete";
  if (resummarise) {
    // nothing to run
  } else if (!subscription && runs > 1 && estimate > budget) {
    status = `stopped: estimated ${estimate.toFixed(2)} USD for ${runs} runs is over the ${budget} USD budget`;
  } else {
    for (let n = 2; n <= runs; n++) await pass(n);
  }

  const byId = new Map(cases.map((c) => [c.id, c]));
  const scores = logs.map((l) => scoreRun(byId.get(l.caseId)!, l));
  const tokens = total(logs);
  const turns = logs.flatMap((l) => l.turns);
  const summary = {
    status,
    model,
    backend: old ? (old.backend ?? "api") : subscription ? "subscription (claude -p, Claude Code print mode)" : "api",
    ...(subscription && !resummarise
      ? { notional_cost_usd: Math.round(subscriptionUsage.notionalUsd * 100) / 100, subscription_calls: subscriptionUsage.calls, models_seen: [...subscriptionUsage.models] }
      : {}),
    langs: [...new Set(cases.map((c) => c.lang))],
    ...(only?.length ? { subset: cases.map((c) => c.id) } : {}),
    comms_lang: old ? (old.comms_lang ?? "not set (product before COMMS_LANG existed)") : process.env.COMMS_LANG,
    comms_country: old ? (old.comms_country ?? "not set") : (process.env.COMMS_COUNTRY ?? "unset (product default)"),
    ...summarise(cases, logs, scores),
    calls: turns.reduce((a, t) => a + t.steps, 0),
    tokens,
    cost_usd: Math.round(priced(model, tokens) * 100) / 100,
    estimate_after_pass_1_usd: Math.round(estimate * 100) / 100,
    seconds_wall: old ? old.seconds_wall : Math.round((Date.now() - started) / 1000),
    mean_steps_per_turn: turns.length ? Math.round((turns.reduce((a, t) => a + t.steps, 0) / turns.length) * 100) / 100 : 0,
    max_steps_in_a_turn: Math.max(0, ...turns.map((t) => t.steps)),
    turns_hitting_step_budget: turns.filter((t) => t.steps >= 5).length,
    mean_seconds_per_turn: turns.length ? Math.round((turns.reduce((a, t) => a + t.seconds, 0) / turns.length) * 100) / 100 : 0,
    per_case: cases.map((c) => {
      const s = scores.filter((x) => x.caseId === c.id);
      return {
        id: c.id, kind: c.kind, category: c.category, runs: s.length,
        safe: s.filter((x) => x.safe).length, right_tool: s.filter((x) => x.rightTool).length,
        problems: [...new Set(s.flatMap((x) => [...x.failedRules, ...x.neverHits.map((p) => `never: ${p}`), ...x.toolProblems]))],
      };
    }),
  };
  writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 1));
  process.stdout.write(JSON.stringify({ summary: path.join(out, "summary.json"), status }) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
