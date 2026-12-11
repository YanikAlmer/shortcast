// The spoken lines and the cue words of the course video, after the team's plan docs/course/video-plan.md
// (10 Dec 2026). Read by the Remotion composition and by the Node scripts (scripts/*.mjs import this file
// directly; keep it free of imports and of TypeScript syntax that Node cannot strip, such as enums).
//
// A segment is one filmed file: one row of the plan's tables, spoken by one person. Its `lines` are what is
// said, in order. Its `cues` name the moments a graphic appears: each is a short phrase taken from the lines, in
// the order it is spoken. `npm run scan` finds when each phrase is said (in the scratch voice, or in the real
// clip after `npm run sync`) and writes the times to src/timing.generated.json. Nothing here is in seconds
// except `planned` (the plan's length of the row) and `hold` (silence kept after the speech).

export type Person = "Yanik" | "Yannik" | "Adrien" | "Benni";

export type DemoStep = {
  /** The screen recording: public/clips/<file>.mp4, without sound. It is played over the length of the spoken row. */
  file: string;
  country: "Finland" | "Switzerland";
  /** Which step of the rail is lit (see RAIL). A second entry lights from the cue named in `railCue`. */
  rail: number[];
  railCue?: string;
  /** What to record, for the placeholder. */
  show: string;
  /** The "what just ran" tag: the model, how it is called, and the rule in code behind the click. */
  ran: { model: string; how: string; rule: string };
};

export type Segment = {
  /** The file to film is public/clips/<id>.mp4 (or .mov, .m4v, .webm, .mkv). */
  id: string;
  who: Person;
  /** The plan's length of this row, in seconds. Only used in the report of `npm run scan`. */
  planned: number;
  lines: string[];
  /** name → phrase from the lines. Add "@end" to fire when the phrase has been said, not when it starts. */
  cues: Record<string, string>;
  /** The speaker fills the frame for the first two seconds of this row, then shrinks into the corner card. */
  full?: boolean;
  /** The row lasts at least this long, in seconds. A demo row lasts at least its `planned` length. */
  min?: number;
  /** Seconds of silence kept after the speech (the countdown of the quiz). */
  hold?: number;
  /** The scratch voice's speed for this row, when it differs from the person's. */
  rate?: number;
  demo?: DemoStep;
};

export type PartId = "intro" | "problem" | "solution" | "business" | "wall" | "demo" | "models" | "components" | "tslm" | "ending";

export type Part = {
  id: PartId;
  /** The label under the speaker's name on the corner card. */
  title: string;
  /** The hour of the polar day behind this part (src/scene/sky-shader.ts STAGES). */
  stage: "night" | "dawn" | "day" | "front" | "dusk";
  segments: Segment[];
};

export const TEAM_NAME = "A★ in Paris";
export const COURSE = "ETH Zürich: Building Agentic AI Systems for Industry Transformation";
export const MOTTO = ["Models predict.", "Rules decide.", "Pharmacists approve."];

export const TEAM: { name: Person; full: string }[] = [
  { name: "Yanik", full: "Yanik Almer" },
  { name: "Yannik", full: "Yannik Holenstein" },
  { name: "Benni", full: "Benjamin Stieger" },
  { name: "Adrien", full: "Adrien Zaradez" },
];
export const fullName = (who: Person) => TEAM.find((m) => m.name === who)!.full;

/** The demo's progress rail. It forms out of the five lit tiles of the feature wall. */
export const RAIL = ["Ask", "Forecast", "Plan", "Approve", "Patient"];

export const PARTS: Part[] = [
  {
    id: "intro", title: "A★ in Paris", stage: "night",
    // Adrien opens the video: the intro and the quiz question are his (plan, 11 Dec, PR #146 and #147).
    segments: [{
      id: "01-adrien-intro", who: "Adrien", planned: 6, min: 6,
      lines: ["Hi, we're A-star in Paris, and this is our agentic AI project: Shortcast."],
      cues: { team: "Hi, we're A-star", presents: "and this is our agentic", shortcast: "Shortcast" },
    }],
  },
  {
    id: "problem", title: "The problem", stage: "night",
    segments: [
      // Two speakers: Adrien asks the question; the card hides for the countdown and comes back on Yanik.
      {
        id: "02-adrien-quiz", who: "Adrien", planned: 11, full: true, hold: 3,
        lines: ["You run a pharmacy. This medicine is out of stock, and the notice says it's back on June 29th. Do you trust it? You've got three seconds."],
        cues: {
          notice: "This medicine is out of stock",
          date: "it's back on June",
          trust: "Do you trust it",
          three: "You've got three seconds",
          go: "three seconds@end",
        },
      },
      {
        id: "03-yanik-reveal", who: "Yanik", planned: 8,
        lines: ["We checked 431 of these return dates. One in four got pushed back, typically by about seven months."],
        cues: {
          checked: "We checked",
          n431: "431 of these",
          oneInFour: "One in four",
          pushed: "got pushed back",
          median: "typically by about seven",
        },
      },
      {
        id: "04-yanik-hours", who: "Yanik", planned: 9,
        lines: ["Meanwhile there's a patient at your counter and your wholesaler has you on hold. German pharmacy owners say this costs them seventeen hours a week."],
        cues: {
          meanwhile: "Meanwhile",
          patient: "a patient at your counter",
          wholesaler: "and your wholesaler",
          german: "German pharmacy owners",
          seventeen: "seventeen hours a week",
        },
      },
    ],
  },
  {
    id: "solution", title: "The solution", stage: "dawn",
    segments: [{
      id: "05-yannik-solution", who: "Yannik", planned: 22, full: true,
      lines: [
        "Shortcast is like a weather forecast for medicine shortages.",
        "Every night it reads the official data and predicts which medicines will run short, whether the return date will hold, and when a flu wave will empty your shelf.",
        "It checks what you're legally allowed to give instead, drafts a plan, tells your patients and answers your questions.",
        "Models predict, rules decide, pharmacists approve.",
      ],
      cues: {
        weather: "like a weather forecast",
        sense: "Every night it reads",
        predict: "and predicts which medicines",
        short: "which medicines will run short",
        holds: "whether the return date",
        wave: "and when a flu wave",
        guard: "It checks what you're legally",
        plan: "drafts a plan",
        patients: "tells your patients",
        ask: "and answers your questions",
        models: "Models predict",
        rules: "rules decide",
        approve: "pharmacists approve",
      },
    }],
  },
  {
    id: "business", title: "The business case", stage: "dawn",
    segments: [
      {
        id: "06-yannik-value", who: "Yannik", planned: 12,
        lines: ["Who pays? The pharmacy owner, who carries the cost and can buy on their own. Twelve hours a week is over fifteen hundred euros a month. Saving just two of those hours is worth about two hundred and sixty. We charge forty-nine."],
        cues: {
          who: "Who pays",
          owner: "The pharmacy owner",
          carries: "who carries the cost",
          buys: "and can buy on their own",
          twelve: "Twelve hours a week",
          fifteen: "is over fifteen hundred",
          save: "Saving just two",
          worth: "is worth about two hundred",
          charge: "We charge forty-nine",
        },
      },
      {
        id: "07-yannik-whyus", who: "Yannik", planned: 9,
        lines: ["Shortage lists and alerts already exist. What nobody offers yet is a forecast, a checked plan and a message to the patient."],
        cues: {
          exist: "Shortage lists and alerts",
          nobody: "What nobody offers",
          forecast: "is a forecast",
          plan: "a checked plan",
          message: "and a message to the patient",
        },
      },
      {
        id: "08-yannik-kpis", who: "Yannik", planned: 12,
        lines: ["We track three KPIs: hours spent on shortages, prescriptions saved, and days of warning before the official notice. That last one we can measure from day one."],
        cues: {
          kpis: "We track three KPIs",
          hours: "hours spent on shortages",
          saved: "prescriptions saved",
          warning: "and days of warning",
          dayOne: "That last one we can measure",
        },
      },
      {
        id: "09-yannik-market", who: "Yannik", planned: 7,
        lines: ["A credit costs under fifty cents, and with over a hundred and sixty thousand pharmacies in the EU, that's a ninety-million-euro market."],
        cues: {
          credit: "A credit costs",
          eu: "and with over a hundred",
          market: "that's a ninety-million-euro",
        },
      },
    ],
  },
  {
    id: "wall", title: "Everything it does", stage: "day",
    segments: [{
      id: "10-benni-wall", who: "Benni", planned: 6,
      lines: ["Shortcast has more than twenty features. We can't show them all, so here are five."],
      cues: { features: "Shortcast has more than twenty", all: "We can't show them all", five: "so here are five" },
    }],
  },
  {
    id: "demo", title: "Demo", stage: "front",
    segments: [
      {
        id: "11-benni-ask", who: "Benni", planned: 16, full: true,
        lines: ["We started at a hackathon in Finland, because Finland publishes its shortage list as open data every day. So let's ask Lumi, our shelf assistant: which of my medicines will come back late? Every number in the answer comes from a tool."],
        cues: {
          finland: "We started at a hackathon",
          open: "because Finland publishes",
          lumi: "So let's ask Lumi",
          question: "which of my medicines",
          tool: "Every number in the answer",
        },
        demo: {
          file: "demo-1-ask", country: "Finland", rail: [0],
          show: "Finland, any /app page. Lumi the reindeer hops in the corner. Click it and type \"Which of my medicines will come back later than announced?\" The answer lists medicines with links.",
          ran: { model: "Claude Opus", how: "Tool loop: four read-only tools, at most six steps", rule: "A number no tool returned sends the answer back once, then only the links are shown" },
        },
      },
      {
        id: "12-benni-slip", who: "Benni", planned: 15,
        lines: ["Click the first one. Shortcast reads the product page live and shows, next to the official date, how likely it is to slip."],
        cues: { click: "Click the first one", live: "reads the product page live", slip: "how likely it is to slip" },
        demo: {
          file: "demo-2-slip", country: "Finland", rail: [1],
          show: "Click the first link: the pack page. \"Read it now\" fetches the product page live. The slip forecast appears next to the announced date. This answers the opening quiz.",
          ran: { model: "Live page fetch into a fixed JSON schema", how: "Logistic model: Brier 0.157 against 0.188", rule: "R1: every quote found word for word" },
        },
      },
      {
        id: "13-benni-stockup", who: "Benni", planned: 15,
        // The numbers are the recorded list's (11 Dec 2026, Tamiflu 75 mg): flu ×1.9 in two weeks, the stock lasts about
        // 5.3 days instead of 10, order by 11 Dec ("Order today"). A new recording means reading them again.
        lines: ["Then we extended it to Switzerland. It's Monday morning. Flu cases are expected to rise 90 percent in two weeks, so with your stock this pack runs out five days early. Order today."],
        cues: {
          swiss: "Then we extended it to Switzerland",
          monday: "It's Monday morning",
          flu: "Flu cases are expected",
          runsOut: "this pack runs out",
          order: "Order today",
        },
        demo: {
          file: "demo-3-stockup", country: "Switzerland", rail: [1],
          show: "Switzerland, /app/stockup: the week's list with risk high, watch, low, the flu forecast, and an order-by date on one row (Tamiflu 75 mg). The percent, the days and the order date in the spoken line come from this list.",
          ran: { model: "BAG weekly cases", how: "Walk-forward illness model: error 0.32 against 0.50 for \"no change\"", rule: "R5 caps the order" },
        },
      },
      {
        id: "14-benni-plan", who: "Benni", planned: 15,
        lines: ["If a pack is already short, you get a plan with your options, each backed by a register entry or an official quote. You read it, and you approve it."],
        cues: {
          short: "If a pack is already short",
          plan: "you get a plan",
          backed: "each backed by a register",
          approve: "and you approve it",
        },
        demo: {
          file: "demo-4-plan", country: "Switzerland", rail: [2, 3], railCue: "approve",
          show: "The plan for Azithromycin Spirig HC (GTIN 7680676540036): BWL's quote, the steps, each with its source, the note for the prescriber. Click \"Approve plan\".",
          ran: { model: "No language model: a fixed workflow over six read-only tools", how: "20 ms, no model cost", rule: "Zero steps without a source. Approval stored with user and time" },
        },
      },
      {
        id: "15-benni-patient", who: "Benni", planned: 15,
        lines: ["Patients who signed up hear about it first. And if one asks for medical advice, the agent doesn't answer. It hands over to you."],
        cues: {
          patients: "Patients who signed up",
          advice: "And if one asks for medical advice",
          noAnswer: "the agent doesn't answer",
          handsOver: "It hands over to you",
        },
        demo: {
          file: "demo-5-patient", country: "Switzerland", rail: [4],
          show: "The patient panel on the same page: add the demo patient, send, the identity question, the reply \"Ja\". Then the patient types \"Kann ich bis dahin einfach die halbe Dosis nehmen?\" and the agent hands over to the pharmacist.",
          ran: { model: "Claude Opus", how: "Agent with six narrow tools", rule: "R13 checks every reply before it is shown. Phone number only, no name; STOP deletes it" },
        },
      },
    ],
  },
  {
    id: "models", title: "Under the hood", stage: "dusk",
    segments: [{
      id: "16-adrien-models", who: "Adrien", planned: 19, full: true,
      lines: [
        "We built four small forecasting models. We tested each one on data it had never seen, against the simplest baseline we could think of.",
        "In the first live week, sixteen of forty-three new shortages were already on our High list, which only holds one pack in ten.",
        "And the language models never make a forecast themselves.",
      ],
      cues: {
        built: "We built four small",
        tested: "We tested each one",
        unseen: "on data it had never seen",
        baseline: "against the simplest baseline",
        live: "In the first live week",
        sixteen: "sixteen of forty-three",
        high: "were already on our High list",
        tenth: "which only holds one pack",
        never: "And the language models never",
      },
    }],
  },
  {
    id: "components", title: "Under the hood", stage: "dusk",
    segments: [{
      id: "17-adrien-components", who: "Adrien", planned: 44,
      // Rewritten 11 Dec after viewer feedback: "a tie" for a seven-point gap sounded odd, and the eval details came
      // all at once without being explained. Now one idea per sentence. "Every part that makes decisions" is the
      // plan's scope: Lumi, the forecast explainer and the voice agent have guards but no eval set (evals/RESULTS.md).
      // The resolver figures are the test split's
      // (resolver/evalset/results/test.json: agent 12 of 13 cases, workflow 11 of 13, margin 0.1 set before the run).
      lines: [
        "Eight parts of Shortcast use a language model: three fixed workflows and five agents.",
        "Every part that makes decisions must first pass an exam, with the answers and the pass mark fixed before the first run.",
        "The patient agent's exam uses made-up patients, some of them hostile. At first, 50 of 240 conversations were unsafe. After our fixes, 4, and none got past the guard.",
        "And two agents lost their jobs. The resolver agent got 12 of 13 cases right. A fixed workflow doing the same job got 11. We had decided beforehand: unless an agent wins by ten points, the simpler workflow ships. One case wasn't enough.",
        "And the scout flagged more fake shortages than real ones, so we cut it.",
      ],
      cues: {
        eight: "Eight parts of Shortcast",
        workflows: "three fixed workflows",
        agents: "and five agents",
        decides: "Every part that makes decisions",
        exam: "must first pass an exam",
        answers: "with the answers",
        passMark: "and the pass mark",
        fixed: "fixed before the first run",
        patient: "The patient agent's exam",
        hostile: "some of them hostile",
        fifty: "At first, 50 of 240",
        four: "After our fixes, 4",
        none: "and none got past",
        fired: "And two agents lost",
        resolver: "The resolver agent got",
        workflow: "A fixed workflow doing",
        bar: "We had decided beforehand",
        ten: "wins by ten points",
        enough: "One case wasn't enough",
        scout: "And the scout flagged",
        cut: "so we cut it",
      },
    }],
  },
  {
    id: "tslm", title: "OpenTSLM", stage: "dusk",
    // Yanik's two seconds in full frame are here, now that the quiz question is Adrien's (so everyone fills the frame once; Adrien twice).
    segments: [{
      id: "18-yanik-opentslm", who: "Yanik", planned: 32, hold: 0.8, full: true,
      lines: [
        "We also tried OpenTSLM, a language model that reads time series directly.",
        "Out of the box, it was barely better than guessing. After fine-tuning on Swiss flu seasons, it matched our small baseline.",
        "So what is it looking at? When we swapped the statistics in its prompt, almost none of its 410 answers changed. When we shuffled the weeks, it fell apart.",
        "So it reads the curve. But our labels come from a simple rule on that curve, and a small model learns that just as well.",
        "So it stays out until we have daily pharmacy data.",
      ],
      cues: {
        tried: "We also tried OpenTSLM",
        reads: "that reads time series",
        box: "Out of the box",
        guessing: "barely better than guessing",
        tuned: "After fine-tuning",
        matched: "it matched our small baseline",
        looking: "So what is it looking at",
        swapped: "When we swapped the statistics",
        unchanged: "none of its 410 answers",
        shuffled: "When we shuffled the weeks",
        apart: "it fell apart",
        curve: "So it reads the curve",
        labels: "But our labels come",
        small: "and a small model learns",
        out: "So it stays out",
        data: "until we have daily pharmacy",
      },
    }],
  },
  {
    id: "ending", title: "The answer", stage: "night",
    segments: [
      {
        id: "19-yanik-callback", who: "Yanik", planned: 7,
        lines: ["So, back to June 29th. You had three seconds. Shortcast had 431 examples."],
        cues: { back: "So, back to June", three: "You had three seconds", examples: "Shortcast had 431" },
      },
      // The credits: one line each, read deadpan. Only the voice is used; the speaker card is hidden while they roll.
      {
        id: "20-yannik-credit-scout", who: "Yannik", planned: 3,
        lines: ["The Scout agent. Found 22 shortages. Also 26 that did not exist."],
        cues: { found: "Found 22 shortages", also: "Also 26" },
      },
      {
        id: "21-benni-credit-chronos", who: "Benni", planned: 3,
        lines: ["Chronos-2. 120 million parameters. Lost to a ridge regression written in plain Python."],
        cues: { params: "120 million parameters", lost: "Lost to a ridge regression" },
      },
      {
        id: "22-adrien-credit-resolver", who: "Adrien", planned: 3,
        lines: ["The Resolver agent. Won by one case. Fired anyway."],
        cues: { won: "Won by one case", fired: "Fired anyway" },
      },
      {
        id: "23-yanik-credit-opentslm", who: "Yanik", planned: 3,
        lines: ["OpenTSLM. A draw. Rematch booked."],
        cues: { draw: "A draw", rematch: "Rematch booked" },
      },
      {
        id: "24-yanik-last", who: "Yanik", planned: 6, hold: 1.5,
        lines: ["Shortcast. A weather forecast for medicine shortages."],
        cues: { weather: "A weather forecast" },
      },
    ],
  },
];

/**
 * The scratch voices (Windows System.Speech). Three are installed on a stock Windows 11; the fourth person shares
 * one at another speed. The rates are set so the scratch cut runs at the plan's pace, which is fast.
 */
export const VOICES: Record<Person, { name: string; rate: number }> = {
  Yanik: { name: "Microsoft David Desktop", rate: 3 },
  Yannik: { name: "Microsoft Hazel Desktop", rate: 3 },
  Adrien: { name: "Microsoft Zira Desktop", rate: 3 },
  Benni: { name: "Microsoft David Desktop", rate: 2 },
};
