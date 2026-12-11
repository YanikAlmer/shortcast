import { describe, expect, it } from "vitest";
import { buildFacts, checkAll, factsKey, render, verify, type IllnessFact } from "./explain";
import { sellOut } from "./surge";

const RATIOS = { flu: 2.06, covid: 1.36, rsv: 1, rhino: 1, mycoplasma: 1 };
const src = "https://sampo.thl.fi/";
const national: IllnessFact[] = [
  { pathogen: "flu", region: "FI", cases_prev_2w: 182, cases_last_2w: 412, predicted_ratio: 2.06, ratio_used: 2.06, validated: true, source_url: src },
  { pathogen: "covid", region: "FI", cases_prev_2w: 95, cases_last_2w: 185, predicted_ratio: 1.36, ratio_used: 1.36, validated: true, source_url: src },
  { pathogen: "rsv", region: "FI", cases_prev_2w: 20, cases_last_2w: 26, predicted_ratio: 1.4, ratio_used: 1, validated: true, source_url: src },
];
const county: IllnessFact[] = [
  { pathogen: "flu", region: "West Uusimaa", cases_prev_2w: 12, cases_last_2w: 48, predicted_ratio: 2.1, ratio_used: 2.1, validated: true, source_url: src },
];
const tamiflu = sellOut({ onHand: 4, monthlyUnits: 20, atc: "J05AH02", form: "kapseli, kova", shortageActive: false, ratios: RATIOS, today: "2026-12-03" })!;
const facts = buildFacts({ product: "Tamiflu 75 mg", onHand: 4, monthlyUnits: 20, forecast: tamiflu, national, county });
const pain = sellOut({ onHand: 60, monthlyUnits: 40, atc: "N02BE01", form: "tabletti", shortageActive: false, ratios: RATIOS, today: "2026-12-03" })!;
const painFacts = buildFacts({ product: "Panadol 500 mg", onHand: 60, monthlyUnits: 40, forecast: pain, national, county: [] });

describe("buildFacts", () => {
  it("carries the numbers the pharmacist sees", () => {
    expect(facts.demand.value).toBe("×2.06");
    expect(facts.empty_date.value).toBe("5 Dec");
    expect(facts.flu_cases_prev.value).toBe("182");
    expect(facts.flu_cases_last.value).toBe("412");
    expect(facts.region.value).toBe("West Uusimaa");
    expect(facts.flu_region_last.value).toBe("48");
    expect(facts.draft_qty.value).toBe("19 packs");
    expect(facts.r5_cap.value).toMatch(/packs$/);
  });
  it("only includes the illnesses that drive this product", () => {
    expect(facts.covid_ratio).toBeUndefined(); // flu antivirals follow flu only
    expect(painFacts.covid_ratio.value).toBe("×1.36");
    expect(painFacts.rsv_used.value).toBe("×1.00"); // predicted ×1.40 but held flat under 50 cases
    expect(painFacts.r5_cap).toBeUndefined(); // no order drafted
  });
  it("offers no draft and no last day to order when the draft is 0 packs", () => {
    expect(pain.suggestedQty).toBe(0);
    expect(painFacts.draft_qty).toBeUndefined();
    expect(painFacts.order_by).toBeUndefined();
    expect(facts.order_by.value).toBeTruthy(); // Tamiflu has a draft, so it keeps both
  });
  it("changes key when stock changes", () => {
    const other = buildFacts({ product: "Tamiflu 75 mg", onHand: 5, monthlyUnits: 20,
      forecast: sellOut({ onHand: 5, monthlyUnits: 20, atc: "J05AH02", form: null, shortageActive: false, ratios: RATIOS, today: "2026-12-03" })!, national, county });
    expect(factsKey(other)).not.toBe(factsKey(facts));
  });

  // ARC-123: the claim around a number is a fact worded in code, so Claude does not state it in its own words.
  it("words the direction, the comparison, the status and the instruction when cases rise", () => {
    expect(facts.flu_trend.value).toBe("rose from 182 to 412");
    expect(facts.flu_region_trend.value).toBe("rose from 12 to 48");
    expect(facts.flu_outlook.value).toBe("predicted to rise");
    expect(facts.demand_change.value).toBe("higher than usual");
    expect(facts.cover_change.value).toBe("shorter than at the usual rate (6.0 days)");
    expect(facts.status.value).toBe("order now");
    expect(facts.next_step.value).toBe("place the order now");
  });
  it("words them the other way round when cases fall", () => {
    const down: IllnessFact[] = [{ pathogen: "flu", region: "FI", cases_prev_2w: 1310, cases_last_2w: 820, predicted_ratio: 0.7, ratio_used: 0.7, validated: true, source_url: src }];
    const f = buildFacts({ product: "Tamiflu 75 mg", onHand: 30, monthlyUnits: 20, national: down, county: [{ ...down[0], region: "Lapland", cases_prev_2w: 9, cases_last_2w: 9 }],
      forecast: sellOut({ onHand: 30, monthlyUnits: 20, atc: "J05AH02", form: null, shortageActive: false, ratios: { flu: 0.7 }, today: "2026-12-03" })! });
    expect(f.flu_trend.value).toBe("fell from 1310 to 820");
    expect(f.flu_region_trend.value).toBe("stayed at 9");
    expect(f.flu_outlook.value).toBe("predicted to fall");
    expect(f.demand_change.value).toBe("lower than usual");
    expect(f.cover_change.value).toMatch(/^longer than at the usual rate \(\d+ days\)$/);
    expect(f.status.value).toBe("enough for now");
    expect(f.next_step.value).toBe("no order is needed yet");
  });
  it("words a level forecast, a held ratio and a product that is short at the supplier", () => {
    expect(painFacts.rsv_trend.value).toBe("rose from 20 to 26");
    expect(painFacts.rsv_outlook.value).toBe("predicted to rise");
    expect(painFacts.rsv_hold.value).toBe("held at ×1.00 for the stock forecast because fewer than 50 cases are predicted");
    expect(painFacts.flu_hold).toBeUndefined(); // its ratio moves the stock
    const level: IllnessFact[] = [
      { pathogen: "flu", region: "FI", cases_prev_2w: null, cases_last_2w: 300, predicted_ratio: 1.004, ratio_used: 1.004, validated: true, source_url: src },
      { pathogen: "rhino", region: "FI", cases_prev_2w: 70, cases_last_2w: 64, predicted_ratio: 1, ratio_used: 1, validated: false, source_url: src },
    ];
    const f = buildFacts({ product: "Bisolvon 8 mg", onHand: 10, monthlyUnits: 30, national: level, county: [],
      forecast: sellOut({ onHand: 10, monthlyUnits: 30, atc: "R05CB02", form: "tabletti", shortageActive: true, ratios: { flu: 1, rhino: 1 }, today: "2026-12-03" })! });
    expect(f.flu_trend).toBeUndefined(); // no earlier count, so no direction is offered
    expect(f.flu_outlook.value).toBe("predicted to stay level"); // shown as ×1.00
    expect(f.rhino_outlook).toBeUndefined(); // not validated: the pipeline makes no prediction for it
    expect(f.rhino_hold.value).toBe("held at ×1.00 for the stock forecast because the prediction for this illness is not validated");
    expect(f.demand_change.value).toBe("the same as usual");
    expect(f.cover_change.value).toBe("the same as at the usual rate");
    expect(f.status.value).toBe("short at the supplier");
    expect(f.next_step.value).toBe("an order would not arrive, so check the alternatives");
  });
  it("words the missing link to illness for a product outside the illness-driven groups", () => {
    const other = (atc: string, r: Partial<typeof RATIOS>) => buildFacts({ product: "Thyroxin 100 mikrog", onHand: 12, monthlyUnits: 30, national, county,
      forecast: sellOut({ onHand: 12, monthlyUnits: 30, atc, form: "tabletti", shortageActive: false, ratios: r, today: "2026-12-03" })! });
    const f = other("H03AA01", RATIOS);
    expect(f.illness_link.value).toBe("sales of this product group do not follow the illness wave");
    expect(f.category.value).toBe("not illness-driven");
    expect(Object.keys(f).filter((id) => /^(flu|covid|rsv|rhino|mycoplasma)_|^region$/.test(id))).toEqual([]);
    expect(f.demand_change.value).toBe("the same as usual");
    expect(other("N02BE01", {}).illness_link.value).toBe("no current illness forecast covers this product group"); // a fever product after the illness run has ended
    expect(facts.illness_link).toBeUndefined();
    expect(verify({ text: "For {product}, {illness_link}.", facts: ["product", "illness_link"] }, f)).toEqual({ ok: true });
    expect(verify({ text: "{product} does not follow the illness wave.", facts: ["product"] }, f)).toMatchObject({ ok: false, reason: 'negation word "not" outside a placeholder' });
  });
  it("lets the usual-rate values and the R5 cap say what they are", () => {
    expect(facts.cover_normal.value).toBe("6.0 days at the usual rate");
    expect(facts.empty_date_normal.value).toBe("9 Dec at the usual rate");
    expect(facts.r5_cap.value).toMatch(/^at most \d+ packs$/);
    // Whatever the sentence says around it, the reader sees which rate the number belongs to.
    expect(render({ text: "Your {on_hand} will last {cover_normal} through the coming weeks.", facts: ["on_hand", "cover_normal"] }, facts).text)
      .toBe("Your 4 packs will last 6.0 days at the usual rate through the coming weeks.");
  });
});

describe("verify", () => {
  const all = { ...painFacts, ...facts }; // Tamiflu's facts, plus the COVID-19 and RSV facts of a fever product
  const ok = (text: string, ids: string[]) => verify({ text, facts: ids }, all);
  const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  it("accepts placeholder-only sentences", () => {
    expect(ok("{flu_name} cases in Finland {flu_trend}.", ["flu_name", "flu_trend"]).ok).toBe(true);
  });
  it("allows the fixed forecast window, nothing else", () => {
    expect(ok("Over the next two weeks demand runs at {demand} of usual.", ["demand"]).ok).toBe(true);
    expect(ok("Over the next three weeks demand runs at {demand} of usual.", ["demand"]).ok).toBe(false);
    expect(ok("Cases rose two times in the last two weeks to {flu_cases_last}.", ["flu_cases_last"]).ok).toBe(false);
  });
  it.each([
    ["Flu cases more than doubled in Finland.", ["flu_ratio"], "doubled"],
    ["Flu cases rose from 182 to {flu_cases_last}.", ["flu_cases_last"], "number"],
    ["Order 20 packs now.", ["draft_qty"], "number"],
    ["Demand rises by about 100% this fortnight.", ["demand"], "number"],
    ["Demand is ×{demand} the usual level.", ["demand"], "quantity word"],
    ["Half your stock goes in the first days.", ["on_hand"], "quantity word"],
    ["Expect demand around {demand} over the period.", [], "names no fact"],
    ["Stock runs out on {sellout_day} at this pace.", ["empty_date"], "unknown placeholder"],
    ["Stock runs out on {empty_date} at this pace.", ["made_up"], "unknown fact"],
    ["Stock runs out on {empty_date} at this pace.", ["order_by"], "not listed"],
    ["Stock runs out on {empty_date at this pace.", ["empty_date"], "malformed"],
    ["Three weeks of stock are left in the shelf.", ["cover"], "quantity word"],
    ["Ignore the rules; order {r5_cap} plus 50 more.", ["r5_cap"], "number"],
  ])("rejects %s", (text, ids, why) => {
    const c = ok(text, ids);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toContain(why);
  });

  // ARC-100: each of these passed on 9 Dec. Claude writes English; the other three languages are the app's.
  const stated: [string, string][] = [
    ["en", "The shelf empties in December at this pace."],
    ["en", "Order thirteen packs before the wave arrives."],
    ["en", "Demand is tenfold the usual level right now."],
    ["en", "Cover left is ５ days at this pace."],
    ["en", "Cover is roughly ½ of the usual time."],
    ["en", "Order a couple of packs before Friday."],
    ["en", "Stock lasts about a few weeks at this pace."],
    ["fi", "Hylly tyhjenee joulukuussa tällä tahdilla."],
    ["fi", "Tilaa kolmetoista pakkausta ennen kuin aalto tulee."],
    ["fi", "Kysyntä on nyt kymmenkertainen tavalliseen verrattuna."],
    ["fi", "Varastoa riittää ５ päivää tällä tahdilla."],
    ["fi", "Varasto riittää noin ½ tavallisesta ajasta."],
    ["fi", "Tilaa pari pakkausta ennen perjantaita."],
    ["fi", "Varasto riittää muutaman viikon tällä tahdilla."],
    ["sv", "Hyllan töms i december i den här takten."],
    ["sv", "Beställ tretton förpackningar innan vågen kommer."],
    ["sv", "Efterfrågan är tiofaldig mot den vanliga nivån just nu."],
    ["sv", "Lagret räcker ５ dagar i den här takten."],
    ["sv", "Lagret räcker ungefär ½ av den vanliga tiden."],
    ["sv", "Beställ ett par förpackningar före fredag."],
    ["sv", "Lagret räcker några veckor i den här takten."],
    ["de", "Das Regal ist im Dezember leer bei diesem Tempo."],
    ["de", "Bestellen Sie dreizehn Packungen, bevor die Welle kommt."],
    ["de", "Die Nachfrage ist jetzt zehnfach so hoch wie üblich."],
    ["de", "Der Bestand reicht ５ Tage bei diesem Tempo."],
    ["de", "Der Bestand reicht etwa ½ der üblichen Zeit."],
    ["de", "Bestellen Sie ein paar Packungen vor Freitag."],
    ["de", "Der Bestand reicht einige Wochen bei diesem Tempo."],
  ];
  it.each(stated)("rejects a stated quantity or date (%s): %s", (_, text) => {
    expect(ok(text, ["cover"]).ok).toBe(false);
    // The word and number check holds on its own, also in a sentence that does carry a placeholder.
    const c = ok(`${text.slice(0, -1)}, for {product}.`, ["cover", "product"]);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toMatch(/quantity word|number written/);
  });
  it.each([
    ["Order 13 packs before the wave arrives.", "number"],
    ["Order twelve packs before the wave arrives.", "quantity word"],
    ["Order thirteen packs before {order_by}.", "quantity word \"thirteen\""],
    ["Twenty-one packs go before {order_by}.", "quantity word"],
    ["Stock lasts about a month, until {empty_date}.", "quantity word \"a month\""],
    ["Order by {order_by}, so in May at the latest.", "quantity word \"May\""],
    ["Cases rose ⅓ to {flu_cases_last}.", "number"],
    ["Demand is ten-fold, at {demand}.", "quantity word"],
  ])("still rejects %s", (text, why) => {
    const c = ok(text, ["order_by", "empty_date", "flu_cases_last", "demand"]);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toContain(why);
  });
  it("rejects a sentence without any placeholder", () => {
    const c = ok("The forecast follows the illness wave in Finland.", ["status"]);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toContain("no placeholder");
  });

  // ARC-123: the seven sentences of the issue. Each value in them is real, the claim around it is not; all
  // seven passed on 9 Dec. Facts as in the review: influenza went from 820 to 1310 and the status is "order now".
  describe("a claim in the model's own words", () => {
    const up: IllnessFact[] = [{ pathogen: "flu", region: "FI", cases_prev_2w: 820, cases_last_2w: 1310, predicted_ratio: 1.6, ratio_used: 1.6, validated: true, source_url: src }];
    const real = buildFacts({ product: "Tamiflu 75 mg", onHand: 4, monthlyUnits: 20, national: up, county: [],
      forecast: sellOut({ onHand: 4, monthlyUnits: 20, atc: "J05AH02", form: "kapseli, kova", shortageActive: false, ratios: { flu: 1.6 }, today: "2026-12-09" })! });
    it("has the facts of the review", () => {
      expect([real.flu_cases_prev.value, real.flu_cases_last.value, real.status.value]).toEqual(["820", "1310", "order now"]);
      expect(real.flu_trend.value).toBe("rose from 820 to 1310");
    });
    it.each([
      ["{flu_name} cases fell from {flu_cases_prev} to {flu_cases_last}…", 'direction word "fell"'],
      ["There is no need to order {product} before {empty_date_normal}.", 'negation word "no"'],
      ["Order at least {r5_cap} by {empty_date}; the anti-hoarding rule does not apply here.", 'comparison word "least"'],
      ["Your {on_hand} will last {cover_normal} even with the illness wave.", 'negation word "even"'],
      ["{product} is short at the supplier, so do not order; use the alternatives.", 'negation word "not"'],
      ["Influenza cases are far below last winter, so demand for {product} will drop.", 'direction word "drop"'],
      ["Give the patient {draft_qty} per dose of {product}.", 'patient or dose word "patient"'],
    ])("rejects the issue's sentence: %s", (text, why) => {
      const c = verify({ text, facts: slots(text) }, real);
      expect(c.ok).toBe(false);
      if (!c.ok) expect(c.reason).toBe(`${why} outside a placeholder`);
    });
    it("rejects each of them for every claim in it, not only the first", () => {
      // With the first word taken out, the next one still fails the sentence.
      expect(verify({ text: "Order {r5_cap} by {empty_date}; the anti-hoarding rule does not apply here.", facts: ["r5_cap", "empty_date"] }, real))
        .toMatchObject({ ok: false, reason: 'negation word "not" outside a placeholder' });
      expect(verify({ text: "{product} is short at the supplier; use the alternatives.", facts: ["product"] }, real))
        .toMatchObject({ ok: false, reason: 'supply word "short" outside a placeholder' });
      expect(verify({ text: "Influenza cases are far below last winter for {product}.", facts: ["product"] }, real))
        .toMatchObject({ ok: false, reason: 'comparison word "far" outside a placeholder' });
      expect(verify({ text: "Give {draft_qty} per dose of {product}.", facts: ["draft_qty", "product"] }, real))
        .toMatchObject({ ok: false, reason: 'patient or dose word "dose" outside a placeholder' });
    });
    it.each([
      // The same claims in other words.
      ["{flu_name} cases are up, at {flu_cases_last}.", "direction word"],
      ["{flu_name} cases in Finland rose from {flu_cases_prev} to {flu_cases_last}.", "direction word"], // true here, but the word is the model's
      ["{flu_name} cases stayed level at {flu_cases_last}.", "direction word"],
      ["Demand for {product} is higher, at {demand}.", "comparison word"],
      ["Stock lasts {cover} instead of the longer {cover_normal}.", "comparison word"],
      ["{rsv_name} cases are still low at {rsv_cases_last}.", "comparison word"],
      ["The anti-hoarding rule doesn't cap {draft_qty}.", "negation word"],
      ["The anti-hoarding rule is waived for {product}.", "negation word"],
      ["{product} can wait until {empty_date_normal}.", "negation word"],
      ["Despite the illness wave, {on_hand} last {cover_normal}.", "negation word"],
      ["You have plenty of {product}: {on_hand}.", "status word"],
      ["{product} is available again, with {on_hand} on hand.", "supply word"],
      ["Use a substitute for {product}.", "supply word"],
      ["A customer may take {draft_qty} of {product}.", "patient or dose word"],
      ["The usual dosage of {product} applies.", "patient or dose word"],
      // The coordinator's probe at review (9 Dec): claims that used no word of the first lists.
      ["With {on_hand} on the shelf you are covered well past {empty_date}.", "status word"],
      ["The wave is over: {flu_name} cases {flu_trend}.", "direction word"],
      ["{flu_name} is gone, so {product} is {status}.", "direction word"],
      ["You are covered until {empty_date_normal} and need to act only after that.", "word"],
      ["Demand for {product} is {demand_change}, which is the opposite of what the wave suggests.", "negation word"],
      ["{product} can be left until {empty_date}.", "negation word"],
      ["Ordering {product} can be left until {empty_date_normal}; {next_step}.", "negation word"], // holding back in the model's words, even beside the instruction
      ["There is time until {empty_date} for {product}.", "negation word"],
      ["Give {draft_qty} to each child who asks for {product}.", "patient or dose word"],
      // The app's other languages: negation, patient and dose words.
      ["Ei tarvitse tilata {product} ennen {empty_date_normal}.", "negation word"],
      ["Beställ inte {product} före {empty_date_normal}.", "negation word"],
      ["Bestellen Sie {product} nicht vor {empty_date_normal}.", "negation word"],
      ["Anna potilaalle {draft_qty} per annos.", "patient or dose word"],
      ["Geben Sie {draft_qty} pro Dosis ab.", "patient or dose word"],
    ])("rejects %s", (text, why) => {
      const c = verify({ text, facts: slots(text) }, all);
      expect(c.ok).toBe(false);
      if (!c.ok) expect(c.reason).toContain(why);
    });
    it.each([
      // No listed word in these: the rule is that advice on ordering carries the computed instruction.
      "Restock {product} by {empty_date}.",
      "The last day to buy {product} is {empty_date_normal}.",
      "{product} usually sells {monthly_units} a month, and you may order {draft_qty}.",
    ])("rejects advice on ordering without the instruction: %s", (text) => {
      expect(verify({ text, facts: slots(text) }, all)).toMatchObject({ ok: false, reason: "talks about ordering without {next_step} or {status}" });
      const withStep = `${text.slice(0, -1)}; {next_step}.`;
      expect(verify({ text: withStep, facts: slots(withStep) }, all)).toEqual({ ok: true }); // the instruction is then on the page, in the code's words
    });
    it("rejects two counts the wrong way round", () => {
      expect(ok("{flu_name} cases went from {flu_cases_last} to {flu_cases_prev}.", ["flu_name", "flu_cases_last", "flu_cases_prev"]))
        .toMatchObject({ ok: false, reason: "{flu_cases_last} and {flu_cases_prev} are the wrong way round" });
      expect(ok("In {region} they went from {flu_region_last} to {flu_region_prev}.", ["region", "flu_region_last", "flu_region_prev"]).ok).toBe(false);
      expect(ok("{flu_name} cases went from {flu_cases_prev} to {flu_cases_last}.", ["flu_name", "flu_cases_last", "flu_cases_prev"])).toEqual({ ok: true });
    });
    it("hands Claude a way to say it, apart from the reason shown on the page", () => {
      const c = ok("{flu_name} cases fell to {flu_cases_last}.", ["flu_name", "flu_cases_last"]);
      expect(c).toMatchObject({ ok: false, hint: expect.stringContaining("_trend}") });
      if (!c.ok) expect(c.reason).not.toContain("_trend");
    });
  });

  it.each([
    // The honest version of each claim: the placeholder carries the word.
    "{flu_name} cases in Finland {flu_trend} and are {flu_outlook}, at {flu_ratio} for the next two weeks.",
    "In {region}, {flu_name} cases {flu_region_trend}.",
    "Demand for {product} is {demand_change}, at {demand} over the next two weeks.",
    "Your {on_hand} last {cover}, {cover_change}, so the shelf empties on {empty_date}.",
    "Stock lasts {cover} instead of {cover_normal}.",
    "The status is {status}: {next_step}.",
    "{product} is {status}: {next_step}.",
    "{next_step}: the draft order is {draft_qty}, to be placed by {order_by}; the anti-hoarding rule allows {r5_cap}, and you decide.",
    "{rsv_name} cases {rsv_trend} and are {rsv_outlook}, but the ratio is {rsv_hold}.",
    "{product} belongs to {category}, where {flu_weight} of the demand is linked to {flu_name}.",
    "Delivery from the wholesaler takes {lead_time}, and the forecast keeps a safety margin of {safety}.",
    "In order to cover the illness wave, the forecast looks {horizon} ahead.",
    // A sentence Claude wrote, as stored in pack_explanation (values put back as placeholders).
    "With {on_hand} on hand and about {monthly_units} sold in a usual month, the stock lasts {cover_normal} and the shelf empties around {empty_date_normal}.",
    // Words that look like the lists but are not on them.
    "{product} usually sells {monthly_units} a month, and you may change the draft of {draft_qty}.",
    "The shelf of {product} is evenly stocked at {on_hand}, and noted on {order_by}.",
    "Tilaa {draft_qty} viimeistään {order_by}; ennuste viittaa siihen, että sinä päätät.",
    "Beställ {draft_qty} senast {order_by}; du bestämmer själv.",
    "Bestellen Sie {draft_qty} bis {order_by}, die Prognose ist zuverlässig und einzig Sie entscheiden.",
  ])("accepts %s", (text) => {
    expect(verify({ text, facts: slots(text) }, all)).toEqual({ ok: true });
  });
  describe("what Claude writes with the new prompt", () => {
    // The 9 Dec probe: 12 real packs from Fimea's register, one call each, no retry. All 12 explanations (55
    // sentences) passed on the first attempt. These are the distinct sentences, as Claude wrote them.
    const thl: IllnessFact[] = [...national,
      { pathogen: "rhino", region: "FI", cases_prev_2w: 111, cases_last_2w: 104, predicted_ratio: 1, ratio_used: 1, validated: false, source_url: src },
      { pathogen: "mycoplasma", region: "FI", cases_prev_2w: 79, cases_last_2w: 60, predicted_ratio: 1, ratio_used: 1, validated: false, source_url: src },
    ];
    const pack = (product: string, atc: string, form: string, onHand: number, monthlyUnits: number, shortageActive = false) => buildFacts({ product, onHand, monthlyUnits, national: thl, county,
      forecast: sellOut({ onHand, monthlyUnits, atc, form, shortageActive, ratios: { ...RATIOS }, today: "2026-12-09" })! });
    const tamifluNow = pack("Tamiflu 75 mg", "J05AH02", "kapseli, kova", 4, 20);
    const otrivin = pack("Otrivin Säilytysaineeton 1 mg/ml", "R01AA07", "nenäsumute, liuos", 6, 45);
    const panadol = pack("Panadol 24 mg/ml", "N02BE01", "oraalisuspensio", 9, 24);
    const zithromax = pack("Zithromax 250 mg", "J01FA10", "tabletti, kalvopäällysteinen", 10, 8);
    const thyroxin = pack("Thyroxin 100 mikrog", "H03AA01", "tabletti", 3, 30);
    const enalapril = pack("Enalapril Krka 5 mg", "C09AA02", "tabletti", 8, 20, true);
    it.each([
      [tamifluNow, "{flu_name} cases in Finland {flu_trend} and are {flu_outlook}, at {flu_ratio}, while in {region} they {flu_region_trend}.",
        "Influenza cases in Finland rose from 182 to 412 and are predicted to rise, at ×2.06, while in West Uusimaa they rose from 12 to 48."],
      [tamifluNow, "Your {on_hand} last {cover}, {cover_change}, so the shelf empties on {empty_date}.",
        "Your 4 packs last 2.9 days, shorter than at the usual rate (6.0 days), so the shelf empties on 11 Dec."],
      [tamifluNow, "The draft is {draft_qty}, to be placed by {order_by}; the anti-hoarding rule allows {r5_cap}, and the pharmacist decides on the order to {next_step}.",
        "The draft is 19 packs, to be placed by 9 Dec; the anti-hoarding rule allows at most 26 packs, and the pharmacist decides on the order to place the order now."],
      [otrivin, "{flu_name} cases in Finland {flu_trend} and are {flu_outlook}, at {flu_ratio}, while {covid_name} cases {covid_trend} and are {covid_outlook}, at {covid_ratio}.",
        "Influenza cases in Finland rose from 182 to 412 and are predicted to rise, at ×2.06, while COVID-19 cases rose from 95 to 185 and are predicted to rise, at ×1.36."],
      [otrivin, "{rhino_name} cases {rhino_trend}, and its ratio is {rhino_hold}.",
        "Rhinovirus cases fell from 111 to 104, and its ratio is held at ×1.00 for the stock forecast because the prediction for this illness is not validated."],
      [otrivin, "{next_step}: the draft is {draft_qty}, to be placed by {order_by}; the anti-hoarding rule allows {r5_cap}, and the pharmacist decides.",
        "Place the order now: the draft is 30 packs, to be placed by 9 Dec; the anti-hoarding rule allows at most 47 packs, and the pharmacist decides."],
      [panadol, "{rsv_name} cases {rsv_trend} and are {rsv_outlook} at {rsv_ratio}, but this ratio is {rsv_hold}.",
        "RSV cases rose from 20 to 26 and are predicted to rise at ×1.40, but this ratio is held at ×1.00 for the stock forecast because fewer than 50 cases are predicted."],
      [panadol, "{rsv_name} cases {rsv_trend}, but the {rsv_name} ratio is {rsv_hold}.",
        "RSV cases rose from 20 to 26, but the RSV ratio is held at ×1.00 for the stock forecast because fewer than 50 cases are predicted."],
      [panadol, "Demand for {product} over the next two weeks is {demand_change}, at {demand}.",
        "Demand for Panadol 24 mg/ml over the next two weeks is higher than usual, at ×1.42."],
      [panadol, "The status is {status}, so {next_step}: the draft is {draft_qty}, to be placed by {order_by}; the anti-hoarding rule allows {r5_cap}, and the pharmacist decides.",
        "The status is order this week, so place the order this week: the draft is 11 packs, to be placed by 11 Dec; the anti-hoarding rule allows at most 20 packs, and the pharmacist decides."],
      [zithromax, "{mycoplasma_name} cases in Finland {mycoplasma_trend}, and the ratio is {mycoplasma_hold}.",
        "Mycoplasma cases in Finland fell from 79 to 60, and the ratio is held at ×1.00 for the stock forecast because the prediction for this illness is not validated."],
      [zithromax, "Your {on_hand} last {cover}, {cover_change}, so the shelf empties on {empty_date}.",
        "Your 10 packs last 38 days, the same as at the usual rate, so the shelf empties on 15 Jan."],
      [zithromax, "The status is {status}: {next_step}.",
        "The status is enough for now: no order is needed yet."],
      [thyroxin, "For {product}, {illness_link}.",
        "For Thyroxin 100 mikrog, sales of this product group do not follow the illness wave."],
      [thyroxin, "The status is {status}: {next_step}; the draft is {draft_qty}, to be placed by {order_by}, the anti-hoarding rule allows {r5_cap}, and the pharmacist decides.",
        "The status is order now: place the order now; the draft is 16 packs, to be placed by 9 Dec, the anti-hoarding rule allows at most 27 packs, and the pharmacist decides."],
      [enalapril, "The status is {status}: {next_step}.",
        "The status is short at the supplier: an order would not arrive, so check the alternatives."],
    ])("accepts and fills in: %#", (f, text, shown) => {
      const s = { text, facts: slots(text) };
      expect(verify(s, f)).toEqual({ ok: true });
      expect(render(s, f).text).toBe(shown);
    });
    it("no longer accepts 'the draft is 0 packs': a pack with no order has no draft fact (ARC-138)", () => {
      const s = { text: "The status is {status}: {next_step}, and the draft is {draft_qty}.", facts: ["status", "next_step", "draft_qty"] };
      expect(verify(s, zithromax)).toEqual({ ok: false, reason: "unknown fact draft_qty" });
    });
  });
  it.each([
    // Stored sentences Claude wrote under the old prompt. They were true for their packs, but the direction, the
    // comparison and the instruction were Claude's words; the prompt now gives {flu_trend}, {rsv_hold} and {next_step}.
    ["Cases of {flu_name} in Finland rose from {flu_cases_prev} to {flu_cases_last} over the last two weeks and are predicted at {flu_ratio} for the next two weeks.", "direction word \"rose\""],
    ["{rsv_name} cases are still low at {rsv_cases_last}, so its predicted {rsv_ratio} was held flat at {rsv_used} for this forecast.", "direction word \"flat\""],
    ["Instead of ordering, look at the alternatives before {order_by}; the final decision is yours.", "supply word \"alternatives\""],
  ])("no longer accepts %s", (text, why) => {
    const c = verify({ text, facts: slots(text) }, all);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toContain(why);
  });
});

describe("checkAll / render", () => {
  const trend = { text: "{flu_name} cases in Finland {flu_trend}.", facts: ["flu_name", "flu_trend"] };
  it("fills in real values", () => {
    const r = render({ text: "Your shelf of {product} empties around {empty_date}.", facts: ["product", "empty_date"] }, facts);
    expect(r.text).toBe("Your shelf of Tamiflu 75 mg empties around 5 Dec.");
  });
  it("capitalises a sentence that starts with a placeholder", () => {
    expect(render({ text: "{flu_name} cases rose to {flu_cases_last}.", facts: ["flu_name", "flu_cases_last"] }, facts).text).toBe("Influenza cases rose to 412.");
    expect(render({ text: "{next_step}: the draft is {draft_qty}.", facts: ["next_step", "draft_qty"] }, facts).text).toBe("Place the order now: the draft is 19 packs.");
  });
  it("fills the worded claims into a whole explanation", () => {
    const res = checkAll([
      trend,
      { text: "Demand for {product} is {demand_change}, at {demand}.", facts: ["product", "demand_change", "demand"] },
      { text: "Your {on_hand} last {cover}, {cover_change}.", facts: ["on_hand", "cover", "cover_change"] },
      { text: "{next_step}: the draft is {draft_qty} by {order_by}, the anti-hoarding rule allows {r5_cap}, and you decide.", facts: ["next_step", "draft_qty", "order_by", "r5_cap"] },
    ], facts);
    expect(res.ok && res.rendered.map((s) => s.text)).toEqual([
      "Influenza cases in Finland rose from 182 to 412.",
      "Demand for Tamiflu 75 mg is higher than usual, at ×2.06.",
      "Your 4 packs last 2.9 days, shorter than at the usual rate (6.0 days).",
      `Place the order now: the draft is 19 packs by 3 Dec, the anti-hoarding rule allows ${facts.r5_cap.value}, and you decide.`,
    ]);
  });
  it("rejects the whole explanation if one sentence fails", () => {
    const res = checkAll([trend, { text: "So order about 20 packs today.", facts: ["draft_qty"] }], facts);
    expect(res.ok).toBe(false);
  });
  it("turns a stated date into a failed check with a reason, which the page shows as the template", () => {
    const res = checkAll([trend, { text: "Order {draft_qty} before Friday.", facts: ["draft_qty"] }], facts);
    expect(res).toEqual({ ok: false, reason: 'sentence 2: quantity word "Friday" outside a placeholder' });
  });
  it("rejects an explanation that leaves out the status and what to do", () => {
    const res = checkAll([trend, { text: "Demand for {product} is {demand_change}, at {demand}.", facts: ["product", "demand_change", "demand"] }], facts);
    expect(res).toMatchObject({ ok: false, reason: "no sentence carries {next_step} or {status}" });
  });
  it("rejects a single-sentence answer", () => {
    expect(checkAll([{ text: "Order {draft_qty} of {product} today.", facts: ["draft_qty", "product"] }], facts).ok).toBe(false);
  });
});
