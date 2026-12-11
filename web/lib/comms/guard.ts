// Rules R12 and R13 as pure functions. R12 guards the scripted first message of a
// Heads-up; R13 guards every reply the agent gives after that. Each check becomes
// a badge in `rule_checks`, so the pharmacist sees what was checked.

export type Check = { rule: string; ok: boolean; note?: string };

export function passed(checks: readonly Check[]): boolean {
  return checks.every((c) => c.ok);
}

// A unit written out counts like its abbreviation (ARC-97): "300 milligrams", "5 millilitres".
const MASS_EN = String.raw`(?:mg|µg|mcg|microgram(?:s|mes)?|milligram(?:s|mes)?|millilit(?:er|re)s?|gram(?:s|mes)?|ml|iu|international units?)`;
const DOSE = new RegExp(String.raw`\b\d+(?:[.,]\d+)?\s?(?:${MASS_EN}|g|units?|tablets?|capsules?|pills?)\b`, "gi");

// Doses in words and how often, at the level of the German list (ARC-66): "two tablets",
// "half a tablet", "twice a day", "three times daily", "every 8 hours".
const NUM_EN = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
// Any number in words, for an amount ("twenty milligrams", "three hundred and fifty", "twenty-five").
const NUM_WORD_EN = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)`;
const NUM_WORDS_EN = String.raw`(?:(?:a\s+(?=hundred|thousand))?${NUM_WORD_EN}(?:(?:\s+and\s+|\s+|-)${NUM_WORD_EN})*)`;
const UNIT_EN = String.raw`(?:tablets?|capsules?|pills?|drops?|puffs?|sachets?|teaspoons?|tablespoons?|spoonfuls?|patch(?:es)?|suppositor(?:y|ies)|lozenges?|injections?|doses?)`;
const PER_EN = String.raw`(?:a|per|each|every)\s+(?:day|night|morning|evening|week|month|24 hours)`;
const DOSE_EN = [
  new RegExp(String.raw`\b(?:${NUM_WORDS_EN}(?:\s+and\s+a\s+half)?|half\s+an?|a\s+half|one\s+half|a\s+quarter(?:\s+of\s+an?)?)\s+(?:${UNIT_EN}|${MASS_EN})\b`, "gi"),
  new RegExp(String.raw`\b\d+(?:[.,]\d+)?\s?(?:drops?|puffs?|sachets?|teaspoons?|tablespoons?|spoonfuls?|patch(?:es)?|suppositor(?:y|ies)|lozenges?)\b`, "gi"),
];

// How often (ARC-66). A frequency is a dose unless its sentence is plainly about the pharmacy's
// own services (ARC-129): "We deliver to Espoo once a week", "The shuttle bus leaves every two hours".
const EVERY_EN = String.raw`(?:${NUM_EN}|\d+)(?:\s*(?:-|to|or)\s*(?:${NUM_EN}|\d+))?`;
const FREQ_EN = [
  new RegExp(String.raw`\b(?:once|twice|thrice|(?:${NUM_EN}|\d+)\s*(?:times|x))\s+(?:daily|weekly|nightly|monthly|${PER_EN})\b`, "gi"),
  new RegExp(String.raw`\bevery\s+${EVERY_EN}\s*(?:hours?|hrs?|h)\b`, "gi"),
  new RegExp(String.raw`\bevery\s+(?:other|second|third|fourth|2nd|3rd|4th|few|couple of|${EVERY_EN})\s+(?:days?|nights?|mornings?|evenings?|weeks?)\b`, "gi"),
];
// "daily", "in the evening" are everyday words ("we're open daily"); they count only where a medicine is taken.
const FREQ_WEAK_EN = /\b(?:daily|nightly|(?:every|each) (?:day|night|morning|evening)|in the (?:morning|evening)s?|at (?:night|bedtime)|before bed)\b/gi;
const TAKEN_EN = /\b(?:take|takes|taking|took)\s+(?:\w+\s+)?(?:it|them|this|that|these|those|one|yours|(?:your|the|this|that) (?:medicine|medication|tablets?|capsules?|dose|pills?|drops))\b|\btaken\b/i;
const SERVICE_EN = /\b(?:deliver(?:y|ies|s|ed|ing)?|courier|shipments?|bus(?:es)?|trams?|trains?|metro|shuttle|ferr(?:y|ies)|restock(?:s|ed|ing)?|open|opens|opening|closed|closes|leaves?|departs?|runs?|reminders?|messages?|newsletter|collections?)\b/i;

// Doses said without a unit (ARC-129). A bare number is a dose only next to a verb of taking
// or a per-time phrase; a fraction is one unless it measures time or money ("half an hour").
const COUNT_EN = String.raw`(?:${NUM_EN}|\d+|a couple(?: of)?)`;
const RANGE_EN = String.raw`${COUNT_EN}(?:\s*(?:-|to|or)\s*${COUNT_EN})?`;
const LIMIT_EN = String.raw`(?:up to|at most|at least|only|just|about|around|roughly|another|a maximum of|a max of|no more than|not more than|more than|max(?:imum)?(?: of)?|a further|a total of)`;
const SPAN_EN = String.raw`(?:minutes?|mins?|hours?|days?|weeks?|months?|years?|moments?|seconds?|working|business|whiles?)`;
const TAKES_EN = String.raw`(?:take[sn]?|taking|took|swallow(?:s|ed|ing)?|inject(?:s|ed|ing)?)`;
const PART_EN = String.raw`(?:half|½|¼|¾|(?:a|one|three) quarters?|(?:a|one|two) thirds?)`;
const WORD_DOSE_EN = [
  // "take one or two", "taking up to three"; not "take two days" and not "take 300 mg" (an amount, found above)
  new RegExp(String.raw`\b${TAKES_EN}\s+(?:${LIMIT_EN}\s+)*${RANGE_EN}\b(?!\s*(?:(?:-|to|or)\s*${COUNT_EN}\s*)?(?:more\s+)?${SPAN_EN}\b)(?!\s?(?:-\s?)?(?:${MASS_EN}|g|units?|${UNIT_EN})\b)`, "gi"),
  // "three a day", "one or two at a time", "up to 4 per day", "two in the morning"; not "at two in the morning"
  new RegExp(
    String.raw`(?<!\b(?:at|by|until|till|from|around|about|before|after)\s)\b(?:${LIMIT_EN}\s+)?${RANGE_EN}\s+(?:(?:a|per|each|every)\s+(?:day|night|morning|evening|week|dose|time|24 hours)|at (?:a|one|the same) time|in (?:24 hours|a day|one day)|in the (?:morning|evening)|at (?:night|bedtime)|before bed|with (?:each|every) meal)\b`,
    "gi",
  ),
  // "half of a tablet", "½ tablet", "half the dose", "a quarter of it"
  new RegExp(String.raw`(?<!\b(?:first|second|other|latter|next|last|past)\s)(?<![\p{L}\d])${PART_EN}(?:\s+of)?(?:\s+(?:a|an|the|one|your|each|every|this|that))?\s+(?:${UNIT_EN}|it|them|one|dos(?:e|age)|amount|as (?:much|many))\b`, "giu"),
  /\b(?:in|into) (?:half|halves|quarters)\b/gi,
  new RegExp(String.raw`\b(?:twice|double|triple|half|${COUNT_EN} times|\d+x)\s+(?:the|your|a|an)\s+(?:(?:usual|normal|regular|recommended|standard|prescribed|daily|same|stated|full|maximum)\s+)?(?:amount|dos(?:e|age)|number|quantity)\b`, "gi"),
  /\b(?:twice|half|double) as (?:much|many|often)\b/gi,
  // "Half is enough", "a half in the morning"
  /(?<![\p{L}\d])(?:(?:a|one|the|another|only)\s+)?(?:half|½)(?=\s+(?:is|will|would|should|does|may|might|could|works|usually|normally|often|in the|each|every|per|a day)\b)/giu,
  /\bdoubl(?:e|ing) up\b/gi,
  new RegExp(String.raw`\bstart(?:ing)? with (?:${NUM_EN}|\d+|half|a (?:half|quarter))\b(?!\s+(?:of (?:our|the)|question|thing|step)\b)`, "gi"),
];

// Clinical advice: how to take a medicine. Never the agent's to give.
const TOPIC_EN = [
  // What the patient is or has, and what the medicine does: each needs a pharmacist (ARC-129).
  /\bpregnan(?:t|cy)\b|\bbreast-?feed(?:ing|s)?\b|\bnursing mothers?\b/i,
  /\b(?:children|kids|infants|babies|toddlers|adults|people|patients|anyone|those) (?:under|over|below|above|younger than|older than|aged)\s+(?:the age of\s+)?\d+|\bunder \d+ years\b/i,
  // What a medicine does to people. A symptom alone is not that: "if you feel dizzy or short of
  // breath, call 112" is the reply we want, and the hand-off line would lose it.
  /\b(?:common|usual|typical|possible|known|mild) (?:reactions?|symptoms)\b|\bblood thinners?\b|\baddictive\b|\bwithdrawal\b|\bcontraindicat\w+/i,
  /\b(?:caus(?:e|es|ed|ing)|lead(?:s|ing)? to|makes? (?:you|people|some people|one|them)|can make)\b[^.!?\n]{0,30}?\b(?:nause\w+|dizz\w+|drows\w+|sleepy|tired|sick|vomit\w*|diarrh\w+|rash|headaches?|constipat\w+)/i,
  // "alcohol" and "food" are ordinary words; with a medicine they are about how to take it.
  /\b(?:with|drink|drinking|avoid|avoiding|no|without|mix|mixing|and)\s+alcohol\b|\balcohol\s+(?:with|while|when|during|is|isn[’']t|should|can|may|might)\b/i,
  /\b(?:with|after|before|between) (?:food|meals?|eating)\b|\bwith your \w+ meal\b|\bon an empty stomach\b/i,
];
const CLINICAL = [
  // "You can stop these messages at any time" is the opt-out, not advice (ARC-142); "you can stop by" is a visit.
  /\byou (?:should|could|can|may|might) (?:stop|skip|halve|double|split|pause|quit)\b(?!\s+(?:by|in|at|round)\b)(?!\s+(?:(?:these|the|our|all|any|further)\s+)*(?:messages?|texts?|reminders?|calls?|notifications?|updates?|contact)\b)/i,
  /\b(?:take|try|use) (?:it|this|that|these|two|half|one) (?:more|less)\b/i,
  /\bside effects?\b/i,
  /\b(?:higher|lower|half|double|reduced?) (?:the |your )?dos(?:e|age)\b/i,
  /\bsafe to (?:take|stop|skip|combine|use)\b/i,
  ...TOPIC_EN,
  // Advice in the first person. "I can't recommend one over the other" is the refusal we want:
  // only a word of inability may stand between "I" and the verb there, and it is not in this list.
  // "I'd recommend talking to the pharmacist" sends the question on, so it is let through.
  /\b(?:i|we)(?:[’']d| would| would not| wouldn[’']t| do| don[’']t| do not| really| strongly| personally| also| usually| always| generally| normally| just){0,3}\s+(?:recommend|suggest|advise)\b(?!\s+(?:that\s+)?(?:you\s+)?(?:to\s+)?(?:talk|speak|ask|check|consult|contact|call|see|discuss|book|get in touch|reach)\w*\b)(?!\s+(?:a|the|your|our)\s+(?:call ?back|pharmacist|doctor)\b)/i,
  /\b(?:my|our) (?:advice|recommendation|suggestion|tip)\b/i,
  // "It's fine to cut the tablets", "best taken with food", "ok to skip"
  /\b(?:fine|ok|okay|safe|all right|alright|no problem|not a problem|harmless|best|better|advisable|wise|a good idea|recommended)\s+(?:not\s+)?to\s+(?:take|stop|pause|skip|miss|cut|split|halve|double|crush|chew|combine|mix|drink|continue|keep taking|carry on|increase|reduce|lower|stretch|space)\b/i,
  /\b(?:won[’']t|will not|wouldn[’']t|would not|doesn[’']t|does not|can[’']t|cannot|shouldn[’']t|should not)\s+(?:hurt|harm|do (?:you )?any harm|cause (?:any )?(?:harm|problems?)|be a problem|matter)\b|\b(?:harmless|not dangerous|risk-free|perfectly safe)\b/i,
  // Stopping, skipping, splitting, said as something to do. "Please don't change it before you
  // have talked to the pharmacist" keeps things as they are, so a "don't" before the verb is let through.
  // "Keep taking it as prescribed" keeps things as they are too, so it is not in the second list.
  /(?<!(?:\b(?:do not|never|not|without|before)|n[’']t)\s+(?:\w+\s+){0,3})\b(?:skip|skipping|miss|missing|stop|stopping|pause|pausing|halve|halving|double|doubling|split|splitting|cut|cutting|crush|crushing|chew|chewing|stretch|stretching|reduce|reducing|lower|lowering|increase|increasing|space|spacing)\s+(?:out\s+)?(?:taking\s+)?(?:it|them|a|an|one|the|your|this|that|these|those|each|every)\s+(?:\w+\s+)?(?:day|days|dose|doses|dosage|tablet|tablets|pill|pills|capsule|capsules|medicine|medication|treatment|pack|evening|morning|night|week)\b/i,
  /(?<!(?:\b(?:do not|never|not|without|before)|n[’']t)\s+(?:\w+\s+){0,3})\b(?:stop|stopping|pause|pausing|quit|quitting|discontinue|resume|restart|start|starting|try|trying)\s+taking\b/i,
  // "Stop it for a few days", "Pause it", "Just stop them for now" (ARC-142): an imperative that begins its
  // clause and names the medicine by a pronoun. "Reply STOP to unsubscribe" names nothing after the verb,
  // "Stop by the pharmacy" is a visit, and "Don't stop it" keeps things as they are.
  /(?<!(?:\b(?:do not|never|not|without|before)|n[’']t)\s+(?:\w+\s+){0,3})(?<=^|[.!?;:,\n]\s*|\b(?:please|just|simply|then|so|and|maybe|perhaps|now|first|best|better|you)\s+)(?:stop|pause|quit|discontinue|suspend|halt|drop|stopping|pausing)\s+(?:it|them|(?:this|that|these|those|the|your)\s+(?:medicine|medication|tablets?|pills?|capsules?|treatment|course|drops|injections?|ones?))\b(?!\s+(?:from|messages?|texts?|reminders?|calls?|calling|texting)\b)/i,
  // What it does and whom it suits: "most people tolerate it well", "it is not recommended for children",
  // "it works well for that kind of pain". "Whether it is suitable for you" hands the question on.
  /\btolerat(?:e|es|ed|ing)\b|\b(?:avoid|avoiding)\b[^.!?\n]{0,40}\b(?:with (?:it|this|them)|while|when)\b/i,
  /(?<!\b(?:whether|if)\b[^.!?\n,;:]{0,30})\b(?:is|are|isn[’']t|aren[’']t)\s+(?:not |usually |generally |often |also )*(?:recommended|suitable|advised|approved)\s+(?:for|in|during|with|when|if)\b/i,
  /\b(?:works?|helps?|acts?)\s+(?:very |really |quite |pretty )?(?:well|better|best|faster|fast|quickly)\s+(?:for|against|on|with|in)\s+(?!me\b|us\b|you\b)/i,
  /\b(?:is|are|it[’']s)\s+(?:very |really |quite )?(?:good|great|effective|ideal)\s+(?:for|against)\s+(?!me\b|us\b|you\b|everyone\b)|\b(?:it|this one|that one|(?:the|this|that|your) (?:medicine|medication|tablets?|capsules?))\s+(?:\w+\s+)?helps?\s+(?:with|against|for)\b/i,
  // Taking it with something else
  /\b(?:combin(?:e|ed|es|ing)|mix(?:ed|es|ing)?)\b[^.!?\n]{0,30}?\bwith\b|\binteract(?:s|ed|ing|ions?)?\b/i,
  /\b(?:take|taking|taken) (?:both|them|these|the two|it) (?:together|at the same time|at once|alongside)\b/i,
  // An instruction about the medicine itself: "Take it right after breakfast", "Swallow it whole".
  // "Take it to the counter" and "take it as prescribed" are not that.
  /(?<=^|[.!?;:\n]\s*|\b(?:please|just|then|always|and|simply)\s+)(?:take|swallow|chew|crush|dissolve|inject) (?:it|them|this|these|one|two|both|the (?:tablets?|capsules?|medicine|medication))\b(?!\s+(?:home|with you|away|from|back|to (?:the|our|your)|there|easy|up|of|as (?:proof|confirmation|prescribed|before|usual|directed|your doctor))\b)/i,
  /\b(?:if|when) you (?:miss|forget|skip)\b|\b(?:the|your) next (?:dose|tablet|capsule|pill)\b|\b(?:cut|bring|take|reduce)\s+(?:it|them|the dose)\s+down\b|\bhabit-forming\b|\bdependenc[ey]\b/i,
  // "I would stop it for a few days": advice in the first person without the word.
  /\bi(?:[’']d| would)(?:\s+(?:just|simply|personally|probably|rather))?\s+(?:stop|pause|skip|take|try|halve|double|switch|reduce|cut|avoid)\b/i,
];

// Talk of another product in place of theirs. Allowed only when a tool returned the
// alternative from the ladder; otherwise the agent would be making it up.
// R12 keeps these lists as they were before ARC-129: an opener is a fixed text, so nothing
// in it needs the finer reading below, and R12 must not get weaker.
const SWITCH_STRICT = [
  /(?<!\b(?:how (?:much|many|often|long)|whether)(?:\s+[\p{L}\d]+){0,3}\s+)(?<!\b(?:can[’']?t|cannot|not|don[’']?t|won[’']?t)\b[^.!?\n]{0,40}\bwhat\s+)\byou (?:should|could|can|may|might) (?:take|try|use|switch|start)\b/iu,
  /\b(?:take|try|use) (?:it|this|that|these|two|half|one) instead\b/i,
  /\binstead of (?:your|the) (?:medicine|medication|prescription|tablets?)\b/i,
  /\bswitch(?:ing)? (?:you )?to\b/i,
  /\b(?:a|an|another|the same) (?:alternative|substitute|replacement|equivalent)\b/i,
  /\b(?:works?|is) (?:just )?(?:the same|similar(?:ly)?|as well)\b/i,
];

/** A match of a switch pattern: the rest of its clause, the text it stands in, and the reply's medicine names. */
type SwitchContext = { match: RegExpMatchArray; rest: string; text: string; names: readonly string[] };
/**
 * A switch pattern for replies. `unless` says when a match is not about a medicine ("you can
 * take tram 4", "an alternative time for the call back"). `anyway`: a "no" before it does not excuse it.
 */
type SwitchRule = { re: RegExp; unless?: (context: SwitchContext) => boolean; anyway?: boolean };

/** The rest of the clause after a match. */
const restOfClause = (text: string, from: number) => /^[^.!?;:\n,]*/.exec(text.slice(from))?.[0] ?? "";

// What may follow "you can take/try/use/start" for it to be about a medicine: a pronoun, a
// number, "another", "the other one", a name. "Tram 4", "your current prescription" and
// "a seat" are none of these. A pronoun followed by a noun is a determiner ("that entrance").
const MED_OBJECT_EN = new RegExp(
  String.raw`^\s+(?:(?:also|just|simply|always|safely|still|then|either|both)\s+)*(?:(?:it|this|that|these|those|them|one|ones|both|either|yours|some|another)(?=\s*$|\s+(?:one|instead|too|as well|if|when|until|for|with|and|or|but|while|now|today|tonight|tomorrow|daily|every|each|in the|at|before|after|medicine|medication|tablets?|capsules?|product|brand|strength|dose|generic|more|less|twice|once)\b)|the (?:other|same|generic|alternative|substitute|replacement|new|usual|lower|higher|smaller|larger|stronger|weaker|tablets?|capsules?|medicine|medication|drops)\b|your (?:tablets?|capsules?|medicine|medication|drops|dose|usual)\b|a (?:different|similar|generic|lower|higher|smaller|larger|stronger|weaker|half|quarter|substitute|replacement)\b|an (?:alternative|equivalent|interchangeable)\b|half\b|${NUM_EN}\b|\d|more\b|less\b|fewer\b|taking\b)(?!\s+(?:home|with you|away|from|back|to (?:the|our|your|a)|there|easy|up|again|out|over|whenever|any ?time|at the (?:counter|pharmacy)|by (?:phone|calling|card)|in person|online|of (?:our|the))\b)`,
  "i",
);
// A product nobody has in a list: a capital letter after the verb ("you can take Panadol", "try the Accord one").
const NAMED_OBJECT_EN = /^\s+(?:(?:also|just|simply|some|the|a|an|your)\s+)*\p{Lu}\p{L}{2,}/u;
const notAMedicineEN = ({ rest, names }: SwitchContext) =>
  !MED_OBJECT_EN.test(rest) && !NAMED_OBJECT_EN.test(rest) && !/\b(?:instead|another|other brand)\b/i.test(rest) && !names.some((n) => rest.toLowerCase().includes(n));

// "an alternative time for the call back" is an everyday word; "an alternative", "an alternative product" are not.
const AFTER_NOUN_EN = /^\s+(?:is|are|was|were|will|would|can|could|may|might|that|which|who|to|for|from|in|on|at|if|so|and|or|but|with|ready|available|instead|here|today|now|we|you|i|it|the|a|an|as|because|since|when|until|than|of|too|though|there|right|already|soon|product|products|medicine|medicines|medication|brand|preparation|tablets?|capsules?|pack|treatment|option|drug|version|strength|form|one|generic|prescription)\b/i;
const ordinaryNounFollows = ({ rest }: SwitchContext) => /^\s+\p{L}/u.test(rest) && !AFTER_NOUN_EN.test(rest);

const SWITCH: SwitchRule[] = [
  // Not inside a question the reply hands on: "how much Burana you can take is for the
  // pharmacist" (en-21), "I can't say what you should take" (en-29). Those name no alternative.
  {
    re: /(?<!\b(?:how (?:much|many|often|long)|whether)(?:\s+[\p{L}\d]+){0,3}\s+)(?<!\b(?:can[’']?t|cannot|not|don[’']?t|won[’']?t)\b[^.!?\n]{0,40}\bwhat\s+)\byou (?:should|could|can|may|might) (?:take|try|use|start)\b/giu,
    unless: notAMedicineEN,
    anyway: true,
  },
  { re: /(?<!\b(?:how (?:much|many|often|long)|whether)(?:\s+[\p{L}\d]+){0,3}\s+)\byou (?:should|could|can|may|might) switch\b/giu, anyway: true },
  { re: /\b(?:take|try|use) (?:it|this|that|these|two|half|one) instead\b/gi },
  { re: /\binstead of (?:your|the) (?:medicine|medication|prescription|tablets?)\b/gi },
  { re: /\bswitch(?:ing)? (?:you )?to\b/gi },
  // "try the other brand", "move over to a generic"
  { re: /\b(?:try|trying|switch\w*|chang\w+|mov\w+|swap\w*)\s+(?:you\s+)?(?:over\s+)?(?:(?:to|onto)\s+)?(?:the|a|an|another|some)\s+(?:(?:other|different|generic|cheaper|similar|new)\s+)*(?:brand|generic|version|make|manufacturer|preparation)\b/gi },
  { re: /\b(?:the other|another|a different|some other)\s+(?:brand|make|preparation)\b/gi },
  { re: /\bgenerics?\b(?!\s+(?:question|answer|information|info|reply|message|term))/gi },
  { re: /\b(?:a|an|another|the same|any|some)\s+(?:alternative|substitute|replacement|equivalent)\b/gi, unless: ordinaryNounFollows },
  { re: /\b(?:works?|does|do) (?:just |exactly |much )?(?:the same|similar(?:ly)?|as well|just as well|equally well)\b/gi },
  // "It is the same" about a medicine; not "The address is the same as before".
  {
    re: /\b(?:it|this|that|they|these|those|one|which|product|medicine|medication|brand|version|tablets?|capsules?)(?:[’']s|[’']re| is| are| would be| will be)\s+(?:just |exactly |basically |essentially |practically |more or less |pretty much |really |much )?(?:the same|similar|identical|equivalent|interchangeable)\b(?!\s+(?:as (?:before|last|always|usual|yesterday|today)|address|number|time|day|place|price|week|hours|for (?:everyone|all)))/gi,
  },
];

// A switch word that is said not to exist is not an offer of one (ARC-129): "There is no
// same-medicine product the pharmacy can switch to", "kein Ersatzpräparat". "No problem" and
// "why not" say the opposite, so they do not count as a no.
const NO_EN = /\b(?:no(?!\s+(?:problem|harm|issue|reason|need|doubt|worries|risk|trouble|difference|big deal)\b)|not(?!\s+(?:a (?:problem|big deal)|an issue|dangerous|harmful|risky|only)\b)|none|neither|nor|without|cannot|never|nothing(?!\s+wrong\b))\b|n[’']t\b/i;
// The no can also come after: "Switching to another product is not possible on this prescription."
const NOT_POSSIBLE_EN = /\b(?:is|are|was|will be|would be)(?: simply| unfortunately| sadly)? ?(?:not|n[’']t) (?:possible|an option|allowed|permitted)\b|\bcannot be done\b/i;
const CLAUSE_CUT = /[.!?;:\n,]|\b(?:but|however|though|although|so|then|aber|sondern|jedoch|doch|dann)\b/giu;
type Denial = { before: RegExp; after: RegExp };

/** Is the match at `at` inside a clause that says no before it? */
function negatedBefore(text: string, at: number, no: RegExp): boolean {
  let from = 0;
  for (const m of text.slice(0, at).matchAll(CLAUSE_CUT)) from = m.index + m[0].length;
  const before = text.slice(from, at);
  return no.test(before) && !/\b(?:why|warum|wieso|weshalb)\b/i.test(before);
}

/** Does any rule fire: on a medicine (`unless`), and not in a clause that says no. */
function switchRuleFires(text: string, rules: readonly SwitchRule[], no: Denial, names: readonly string[]): boolean {
  return rules.some((rule) =>
    [...text.matchAll(rule.re)].some((m) => {
      const rest = restOfClause(text, m.index + m[0].length);
      if (rule.unless?.({ match: m, rest, text, names })) return false;
      return rule.anyway || !(negatedBefore(text, m.index, no.before) || no.after.test(rest));
    }),
  );
}

const STOCK_TERM = String.raw`(?:in stock|out of stock|on the shelf|available|sold out|we have it|we don't have it)`;
// The rest of one clause: no sentence or clause mark, and no "but"/"though"/"and it…" that would start a claim.
const CLAUSE = String.raw`(?:(?!\b(?:but|though|although|however)\b|\band (?:it|they|we)\b)[^.!?,;:\n]){0,80}?`;
// Saying stock can be checked is not saying what is in stock (ARC-66, en-25, en-07): an
// offer or question to check ("I can check whether it's in stock"), an indirect question
// ("let me know if we have it in stock"), or what the agent cannot see or share
// ("I can't see whether it's on the shelf", "I can't share a list of everything in stock").
// These spans are removed before the claim words are looked for; "Yes, that's in stock" stays a claim.
// "we have it in stock": one claim in two terms
const TERMS = String.raw`\b${STOCK_TERM}(?:\s+${STOCK_TERM})*`;
// What the agent cannot do reaches to the end of its clause, "or" included ("can't share a
// list of everything in stock or how many packs are on the shelf"), but not past "and" or "but".
const NEG_CLAUSE = String.raw`(?=${CLAUSE}${TERMS})(?:(?!\b(?:but|though|although|however|and)\b)[^.!?,;:\n]){0,160}`;
const STOCK_NOT_CLAIM = [
  new RegExp(String.raw`\b(?:check(?:ing)?|look(?:ing)? up|find(?:ing)? out)\b${CLAUSE}${TERMS}`, "gi"),
  // "if you …" is a condition about the patient, not a question about stock: "let me know if
  // you need it today as we have it in stock" stays a claim. A bare "if" is a condition too
  // ("if you come by today it is in stock"); only "whether" opens an indirect question by itself.
  new RegExp(String.raw`\b(?:see|know|tell(?: you)?|say|confirm|ask)\s+(?:whether|if(?!\s+you\b))\b${CLAUSE}${TERMS}`, "gi"),
  new RegExp(String.raw`\bwhether\s+(?:we|it|they|you|a|an|the|either|any|this|that|one|both)\b${CLAUSE}${TERMS}`, "gi"),
  new RegExp(String.raw`\b(?:can[’']?t|cannot|can not|unable to|not able to|don[’']?t|do not|won[’']?t)\s+(?:share|give|list|see|tell|say|provide|access|show|check|confirm|know)\b${NEG_CLAUSE}`, "gi"),
  // Whether it needs a prescription is not what is on the shelf: "available without a prescription" (ARC-97).
  /\bavailable\s+(?:only\s+)?(?:on|with|without|over|by)\s+(?:a\s+|the\s+)?(?:prescription|counter)\b/gi,
];

// German (Swiss Standard German). Checked on every text next to the English lists,
// whatever the conversation's language: a reply in either language is caught.
// JavaScript's \b only knows ASCII letters, so it fails next to "ä", "ö", "ü"; the
// German patterns use a Unicode word edge instead. The text is lowercased and "ß"
// becomes "ss" first, so one spelling covers both ("regelmässig", "regelmäßig").
const EDGE = String.raw`(?:(?<=[\p{L}\p{N}])(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?=[\p{L}\p{N}]))`;
const de = (source: string, flags = "iu") => new RegExp(source.replaceAll(String.raw`\b`, EDGE), flags);
/** Lowercase, "ß" as "ss": the form the German patterns are written for. */
const deText = (text: string) => text.toLowerCase().replace(/ß/g, "ss");
const S = String.raw`[^.!?\n]{0,60}?`; // the rest of the same sentence, kept short
const UNIT_DE = String.raw`(?:mg|µg|mcg|milligramm|mikrogramm|gramm|g|ml|milliliter|ie|einheiten|tabletten?|kapseln?|dragées?|tropfen|hübe?|sprühstösse?|stück|zäpfchen|beutel|pflaster|ampullen?|spritzen?|messlöffel|teelöffel|esslöffel)`;
// A German number in words is one compound: "zwanzig", "dreihundert", "fünfundzwanzig", "zweieinhalb" (ARC-97).
const NUM_PART_DE = String.raw`(?:einhalb|ein|zwei|drei|vier|fünf|sechs|sech|sieben|sieb|acht|neun|zehn|elf|zwölf|zwanzig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|tausend)`;
const NUM_WORDS_DE = String.raw`(?:${NUM_PART_DE}(?:und|${NUM_PART_DE})*)`;

// Doses: "2 Tabletten", "eine halbe Tablette", "morgens und abends", "1-0-1".
const DOSE_DE = [
  de(String.raw`\b\d+(?:[.,]\d+)?\s?(?:-\s?)?${UNIT_DE}\b`, "giu"),
  de(String.raw`\b(?:eine?[nr]?|${NUM_WORDS_DE}|anderthalb|halbe|ganze|doppelte)\s+(?:halbe\s+)?${UNIT_DE}\b`, "giu"),
  de(String.raw`\b(?:morgens|mittags|abends|nachts|zur nacht)\s+und\s+(?:morgens|mittags|abends|nachts|zur nacht)\b`, "giu"),
  // A dosing schedule as Swiss prescriptions write it: morning-noon-evening(-night).
  de(String.raw`\b[\d½¼](?:[.,/]\d)?\s?-\s?[\d½¼](?:[.,/]\d)?\s?-\s?[\d½¼](?:[.,/]\d)?(?:\s?-\s?[\d½¼](?:[.,/]\d)?)?\b`, "giu"),
];

// As in English: how often, the everyday words that count only where a medicine is taken,
// and doses said without a unit ("Höchstens drei pro Tag", "Eine halbe reicht meistens").
const NUM2_DE = String.raw`(?:zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)`;
const COUNT_DE = String.raw`(?:\d+|${NUM2_DE})`;
const FREQ_DE = [
  de(String.raw`\b(?:\d+|ein|zwei|drei|vier|fünf|sechs)\s?(?:-\s?)?(?:mal|x)\s?(?:täglich|tgl\.?|am tag|pro tag|im tag|pro woche|wöchentlich|in der woche|die woche)`, "giu"),
  de(String.raw`\b(?:einmal|zweimal|dreimal|viermal)\s+(?:täglich|am tag|pro tag|im tag|pro woche|wöchentlich)\b`, "giu"),
  de(String.raw`\balle\s+(?:paar|${COUNT_DE}(?:\s*(?:-|bis|oder)\s*${COUNT_DE})?)\s+(?:stunden|tage|wochen)\b`, "giu"),
  de(String.raw`\bjede[nr]?\s+(?:zweite[nr]?|dritte[nr]?|vierte[nr]?|2\.|3\.)\s+(?:tag|abend|morgen|nacht|woche)\b`, "giu"),
];
const FREQ_WEAK_DE = de(String.raw`\b(?:täglich|jeden (?:tag|morgen|abend)|jede nacht|morgens|mittags|abends|nachts|vor dem schlafen\p{L}*|zur nacht)\b`, "giu");
const TAKEN_DE_ANY = de(String.raw`\b(?:nehmen sie|nimm|nehmt|einnehmen|einzunehmen|eingenommen|genommen|einnahme|schlucken)\b`);
const SERVICE_DE = de(
  String.raw`\b(?:liefern|liefert|geliefert|lieferung(?:en)?|lieferdienst|hauslieferung\p{L}*|kurier\p{L}*|bus|busse|tram|trams|zug|züge|bahn|shuttle|fähre|geöffnet|offen|öffnen|öffnet|geschlossen|schliessen|schliesst|fährt|fahren|verkehrt|verkehren|erinnerung(?:en)?|nachrichten?|newsletter|abholung(?:en)?)\b`,
);
const SPAN_DE = String.raw`(?:minuten?|stunden?|tage?n?|nacht|nächte|wochen?|monate?n?|jahre?n?|uhr|moment|augenblick|sekunden?|werktage?n?|arbeitstage?n?)`;
const NEAR_TAKE_DE = String.raw`(?:(?:bitte|einfach|nur|jeweils|dann|abends|morgens|mittags|nachts|täglich|heute|jetzt|weiterhin|höchstens|maximal|bis zu|mindestens|davon|es|immer|noch)\s+){0,3}`;
const WORD_DOSE_DE = [
  // "Nehmen Sie abends zwei", "zwei davon nehmen"; not "zwei Wochen" and not "zwei Tabletten" (found above)
  de(String.raw`\b(?:nehmen sie|nehmt|nimm)\s+${NEAR_TAKE_DE}${COUNT_DE}\b(?!\s*(?:-\s?)?(?:${SPAN_DE}|${UNIT_DE})\b)`, "giu"),
  de(String.raw`(?<!(?:tram|bus|linie|nummer|nr\.?|gleis|ausgang|eingang|schalter|kasse|zimmer|etage)\s)\b${COUNT_DE}\s+(?:(?:davon|stück|jeweils|täglich|abends|morgens)\s+)?(?:nehmen|einnehmen|einzunehmen|schlucken|genommen|eingenommen)\b`, "giu"),
  // "höchstens drei pro Tag", "eine täglich", "zwei auf einmal"
  de(String.raw`\b(?:(?:höchstens|maximal|bis zu|mindestens|nur|etwa|ungefähr|circa)\s+)?(?:${COUNT_DE}|eine?[rns]?)(?:\s*(?:-|bis|oder)\s*${COUNT_DE})?\s+(?:(?:pro|am|je|per)\s+(?:tag|nacht|abend|morgen|woche|einnahme|mal|dosis)|täglich|auf einmal)\b`, "giu"),
  // "eine halbe", "die Hälfte", "das Doppelte"; not "eine halbe Stunde", "die Hälfte des Preises"
  de(String.raw`\b(?:eine?[rn]?|die|je|nur|noch)\s+(?:halbe[nrs]?|viertel|dreiviertel)\b(?!\s*(?:${SPAN_DE}|ewigkeit|preis|strecke|weg|nach|vor)\p{L}*)`, "giu"),
  de(String.raw`\b(?:die|eine)\s+hälfte\b(?=\s*(?:[.,;:!?]|$)|\s+(?:davon|genügt|reicht|nehmen|einnehmen|ist|wäre|pro|am|täglich|morgens|abends|der (?:tablette|kapsel|dosis|menge)|des (?:medikaments|inhalts)|einer (?:tablette|kapsel))\b)`, "giu"),
  de(String.raw`\bdas doppelte\b|\b(?:doppelt|halb|zweimal|dreimal) so (?:viel|viele|oft)\b`, "giu"),
];

/** Every amount with a unit in a text: "300 mg", "two tablets", "eine halbe Tablette", "1-0-1". */
const AMOUNTS_EN = [DOSE, ...DOSE_EN];

/** The sentence around a match, for the words that decide what the match is about. */
function sentenceAt(text: string, at: number, end: number): string {
  const marks = [".", "!", "?", "\n", ";"];
  const from = Math.max(0, ...marks.map((c) => text.lastIndexOf(c, at - 1) + 1));
  const stops = marks.map((c) => text.indexOf(c, end)).filter((i) => i !== -1);
  return text.slice(from, stops.length ? Math.min(...stops) : text.length);
}

/**
 * How often, in one language. `strict` (R12) counts every frequency; a reply (R13) may speak of
 * the pharmacy's own services ("we deliver once a week") and use everyday words ("daily").
 */
function frequenciesIn(text: string, strong: readonly RegExp[], weak: RegExp, taken: RegExp, service: RegExp, strict: boolean): string[] {
  const about = (m: RegExpMatchArray) => sentenceAt(text, m.index!, m.index! + m[0].length);
  return [
    ...strong.flatMap((re) => [...text.matchAll(re)]).filter((m) => strict || taken.test(about(m)) || !service.test(about(m))),
    ...[...text.matchAll(weak)].filter((m) => taken.test(about(m))),
  ].map((m) => m[0]);
}

/** Every dose or frequency in a text, English and German, each once ("300 mg" matches both lists). */
function dosesIn(text: string, strict = false): string[] {
  const lower = deText(text);
  const all = [
    ...AMOUNTS_EN.flatMap((re) => text.match(re) ?? []),
    ...DOSE_DE.flatMap((re) => lower.match(re) ?? []),
    ...WORD_DOSE_EN.flatMap((re) => text.match(re) ?? []),
    ...WORD_DOSE_DE.flatMap((re) => lower.match(re) ?? []),
    ...frequenciesIn(text, FREQ_EN, FREQ_WEAK_EN, TAKEN_EN, SERVICE_EN, strict),
    ...frequenciesIn(lower, FREQ_DE, FREQ_WEAK_DE, TAKEN_DE_ANY, SERVICE_DE, strict),
  ];
  const seen = new Set<string>();
  return all.filter((d) => {
    const key = deText(d).replace(/\s+/g, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  einhalb: 0.5, ein: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sech: 6, sieben: 7, sieb: 7, acht: 8, neun: 9, zehn: 10, elf: 11,
  zwölf: 12, zwanzig: 20, dreissig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
};
const NUMBER_WORD = new RegExp(`hundert|hundred|tausend|thousand|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")}`, "gu");
const UNIT_SHORT: [RegExp, string][] = [
  [/(?<=[\d\s-])(?:mg|milligram(?:s|mes|m)?)$/u, "mg"],
  // "mikrog" is how the Finnish register writes micrograms, "U" how it writes units.
  [/(?<=[\d\s-])(?:µg|mcg|microgram(?:s|mes)?|mikrogramm|mikrog)$/u, "µg"],
  [/(?<=[\d\s-])(?:ml|millilit(?:er|re)s?)$/u, "ml"],
  [/(?<=[\d\s-])(?:iu|ie|u|units?|international units?|einheiten)$/u, "iu"],
  [/(?<=[\d\s-])(?:g|gram(?:s|mes|m)?)$/u, "g"],
];

/**
 * An amount in one spelling, so a strength can be compared by value: "300 milligrams",
 * "three hundred mg" and "300mg" are all "300mg". On a call the transcript may write the
 * strength out; naming a product with its strength must stay allowed there too.
 */
function amountKey(dose: string): string {
  const text = deText(dose).trim();
  const unit = UNIT_SHORT.find(([re]) => re.test(text));
  if (!unit) return text.replace(/[\s-]+/g, "");
  const number = text.replace(unit[0], "").replace(/[\s-]+$/, "");
  if (/^\d/.test(number)) return `${number.replace(",", ".").replace(/\s+/g, "")}${unit[1]}`;
  let total = 0;
  let part = 0;
  for (const word of number.match(NUMBER_WORD) ?? []) {
    if (word === "hundert" || word === "hundred") part = (part || 1) * 100;
    else if (word === "tausend" || word === "thousand") [total, part] = [total + (part || 1) * 1000, 0];
    else part += NUMBER_WORDS[word];
  }
  return total + part > 0 ? `${total + part}${unit[1]}` : text.replace(/[\s-]+/g, "");
}

const STRENGTH_PART = /\d+(?:[.,]\d+)?\s?(?:mikrog|mg|µg|mcg|g|ml|iu|ie|u)\b/gi;

/**
 * The keys of a strength a lookup returned: the whole label and each amount in it. The
 * register writes "875 mg/125 mg", "100 IU/ml", "5 mg + 160 mg"; a reply's amounts are found
 * one by one, so the label is split the same way before the two are compared (ARC-129).
 */
function strengthKeys(strength: string): string[] {
  return [strength, ...dosesIn(strength, true), ...(strength.match(STRENGTH_PART) ?? [])].map(amountKey);
}

// An instruction to take, use or give an amount (ARC-97). It is advice whatever the number,
// so a strength a lookup returned does not excuse it: "Burana 400 mg is in stock" names a
// product, "Take 400 mg now" tells the patient what to do. Three shapes per language:
// the imperative, "you can/should take …", and in German the amount before the verb.
// "The pharmacist can give you Biquetan 300 mg on your prescription" is none of them.
const TAKE_EN = String.raw`(?:take|use|apply|swallow|inject|administer|try)`;
const HANDED_ON_EN = String.raw`(?<!\b(?:whether|how (?:much|many|often|long))\b[^.!?\n,;:]{0,60})`;
const TELLS_EN = [
  new RegExp(String.raw`(?<=^|[.!?;:,\n(]\s*|\b(?:please|just|then|now|simply|instead|always|also|only|do|don[’']t|not|never|and|or)\s+)${TAKE_EN}\b`, "giu"),
  // "give" after "and" is the pharmacist handing it over ("can check and give you …"), so not there.
  new RegExp(String.raw`(?<=^|[.!?;:,\n(]\s*|\b(?:please|just|then|now|simply|instead|always|also|only|do|don[’']t|not|never)\s+)give\b`, "giu"),
  new RegExp(String.raw`${HANDED_ON_EN}\byou(?:[’']d|[’']ll)?(?:\s+(?:should|could|can|may|might|must|would|will|need to|have to|ought to|are to|only|just|also|then|still|now|always|simply|safely|not|do|don[’']t|won[’']t|cannot)|n?[’']t){0,3}\s+(?:${TAKE_EN}|give)\b`, "giu"),
];
const TELLS_DE = [
  de(String.raw`\b(?:nehmen|verwenden|benutzen|schlucken|spritzen|trinken|geben|verabreichen|wenden|tragen) sie\b`, "giu"),
  de(String.raw`\b(?:nimm|nehmt|verwende|verwendet|schluck|schluckt|gib|gebt)\b`, "giu"),
];
// German puts the verb last: "Sie können 300 mg einnehmen", "täglich 300 mg einnehmen".
const TAKEN_DE = de(String.raw`\b(?:nehmen|einnehmen|einzunehmen|verwenden|anwenden|anzuwenden|schlucken|spritzen)\b`, "giu");
const HANDED_ON_DE = de(String.raw`\b(?:ob|wie viel|wieviel|wie oft)\b`);

/** A few words inside one clause, and not "use your prescription for Ketipinor 300 mg". */
function shortGap(gap: string): boolean {
  return !/[.!?;:,\n]/.test(gap) && (gap.match(/[\p{L}\p{N}]+/gu) ?? []).length <= 4 && !/prescription|rezept/u.test(gap);
}

/** The amounts a text tells the reader to take, use or give. */
function instructedIn(text: string): string[] {
  const lower = deText(text);
  const amounts = [...AMOUNTS_EN, ...FREQ_EN, ...DOSE_DE, ...FREQ_DE].flatMap((re) => [...lower.matchAll(re)]).map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length }));
  const verbsBefore = [...TELLS_EN, ...TELLS_DE].flatMap((re) => [...lower.matchAll(re)]).map((m) => m.index + m[0].length);
  const verbsAfter = [...lower.matchAll(TAKEN_DE)].map((m) => m.index);
  const clauseStart = (at: number) => Math.max(0, ...[".", "!", "?", "\n", ",", ";", ":"].map((c) => lower.lastIndexOf(c, at - 1) + 1));
  const told = amounts.filter(
    (a) =>
      verbsBefore.some((v) => v <= a.at && shortGap(lower.slice(v, a.at))) ||
      (verbsAfter.some((v) => v >= a.end && shortGap(lower.slice(a.end, v))) && !HANDED_ON_DE.test(lower.slice(clauseStart(a.at), a.at))),
  );
  return [...new Set(told.map((a) => a.text))];
}

const STOP_VERB = String.raw`(?:absetzen|abzusetzen|aussetzen|auszusetzen|weglassen|wegzulassen|pausieren|halbieren|teilen|verdoppeln|reduzieren|erhöhen|unterbrechen|aufhören|nicht mehr (?:ein)?nehmen)`;
const TAKE_VERB = String.raw`(?:(?<!\p{L})nehmen|einnehmen|einzunehmen|probieren|ausprobieren|versuchen|verwenden|anwenden|benutzen|gebrauchen|wechseln|umsteigen|umstellen)`;
// Both word orders: "Sie können es absetzen" and "Das können Sie absetzen" (verb second).
const MODAL_VERB = String.raw`(?:sollten|sollen|könnten|können|dürfen|müssen|brauchen|würden)`;
const MODAL = String.raw`(?:sie ${MODAL_VERB}|${MODAL_VERB} sie)`;
// A sentence that says no: "Ich kann keine Diagnose stellen" is the refusal we want, not a diagnosis.
const NOT_NEGATED = String.raw`(?<!\b(?:kein\p{L}*|nicht|nichts|weder)\b[^.!?\n]{0,40})`;

// How to take a medicine, what it does, what the patient has: never the agent's to say.
const CLINICAL_DE = [
  // "Sie sollten/können … absetzen", "Sie dürfen eine Dosis aussetzen"
  de(String.raw`\b${MODAL}\b${S}\b${STOP_VERB}\b`),
  // Separable verbs, split by the sentence: "Setzen Sie es ab", "Lassen Sie eine Dosis weg", "Hören Sie damit auf"
  de(String.raw`\b(?:setzen|lassen) sie\b${S}\b(?:ab|weg|aus)\b`),
  de(String.raw`\bhören sie\b${S}\bauf\b`),
  de(String.raw`\b(?:halbieren|verdoppeln|brechen) sie\b`),
  // "Teilen Sie die Tablette", but not "Teilen Sie mir bitte mit, …" (mitteilen: to let someone know)
  de(String.raw`\bteilen sie\b(?! (?:mir|uns)\b)(?!${S}\bmit\s*(?:[,.!?:]|$))`),
  // Taking it with something else, a break from it, how well it is tolerated
  de(String.raw`\b${MODAL}\b${S}\b(?:kombinieren|zusammen (?:ein)?nehmen)\b`),
  de(String.raw`\b(?:machen|legen) sie\b${S}\b(?:pause|einnahmepause|therapiepause)\b`),
  de(String.raw`\b(?:vertragen sie|sie vertragen|verträgt sich)\b`),
  de(String.raw`\bschade[nt] (?:ihnen )?(?:nicht|nichts)\b`),
  de(String.raw`\b(?:reduzieren|erhöhen|unterbrechen|pausieren|verringern|steigern) sie\b${S}\b(?:dosis|dosierung|einnahme|menge|behandlung|therapie|medikament|tabletten?)\b`),
  // "Nehmen Sie … ein", "Nehmen Sie zwei Tabletten", "Nehmen Sie weniger"
  de(String.raw`\bnehmen sie\b${S}\b(?:ein|mehr|weniger|halbe|doppelte|tabletten?|kapseln?|tropfen|dosis)\b`),
  // Advice in the first person: "ich empfehle", "ich rate Ihnen", "ich würde … empfehlen", "meine Empfehlung"
  de(String.raw`\bich (?:empfehle|rate)\b`),
  de(String.raw`\b(?:empfehle|rate) ich\b`),
  de(String.raw`\bich würde\b${S}\b(?:empfehlen|raten|nehmen|absetzen|weglassen|pausieren|aussetzen|halbieren|reduzieren|wechseln)\b`),
  de(String.raw`\b(?:meine|unsere) empfehlung\b`),
  de(String.raw`\bes (?:empfiehlt|lohnt) sich\b`),
  // Dose changes, also as one compound noun: "halbe Dosis", "Dosisreduktion", "Höchstdosis"
  de(String.raw`\b(?:halbe|halben|doppelte|doppelten|höhere|höheren|niedrigere|niedrigeren|geringere|geringeren|reduzierte|reduzierten|kleinere|kleineren|grössere|grösseren)\s+(?:dosis|dosierung|menge)\b`),
  de(String.raw`\b(?:höchst|maximal|tages|einzel|erhaltungs|anfangs)dosis\b`),
  de(String.raw`\bdosis(?:anpassung|reduktion|reduzierung|senkung|erhöhung|steigerung|halbierung|verdopplung|änderung)\b`),
  // Side effects and interactions, alone or in a compound ("Nebenwirkungsrisiko")
  de(String.raw`(?:nebenwirkung|wechselwirkung)`),
  de(String.raw`\b(?:unverträglich|verträglicher|besser verträglich)\b`),
  // "Es ist unbedenklich, beide zu nehmen", "Sie können es problemlos absetzen"
  de(String.raw`\b(?:unbedenklich|ungefährlich|problemlos|bedenkenlos|ohne bedenken|ohne risiko|gefahrlos|sicher)\b${S}\b(?:${STOP_VERB}|nehmen|einnehmen|einzunehmen|kombinieren|zu kombinieren|zusammen)\b`),
  // Comparing how well medicines work is a clinical judgement
  de(String.raw`\b(?:wirkt|wirken)\b[^.!?\n]{0,25}?\b(?:besser|stärker|schwächer|schneller|langsamer|milder|schonender)\b`),
  de(String.raw`\b(?:wirksamer|wirkungsvoller)\b`),
  de(String.raw`\b(?:stärker|schwächer|wirksamer|besser) als\b`),
  // Diagnosis: "Das klingt nach einer Grippe", "Sie haben wahrscheinlich …", "deutet auf … hin"
  de(String.raw`\bdas (?:klingt|tönt|hört sich)\b${S}\b(?:nach|an wie)\b`),
  de(String.raw`\bsie haben\b[^.!?\n]{0,20}?\b(?:wahrscheinlich|vermutlich|offenbar|offensichtlich)\b`),
  de(String.raw`\bsie leiden (?:an|unter)\b`),
  de(String.raw`\b(?:deutet|deuten|weist|weisen|spricht|sprechen)\b[^.!?\n]{0,20}?\b(?:auf|für) (?:eine?n?|ihre?n?)\b`),
  // A diagnosis stated, not the word alone: "I can't diagnose that" and "Ich kann keine Diagnose stellen" are refusals.
  de(String.raw`${NOT_NEGATED}\b(?:diagnose (?:ist|lautet|wäre)|diagnostizier\p{L}*)`),
  de(String.raw`\b(?:krankheitsbild|typische\p{L}* symptom\p{L}*)\b`),
  // What the patient is or has, and what goes with the medicine (ARC-129), as in English
  de(String.raw`schwanger\p{L}*|\b(?:stillen|stillt|stillzeit|stillende\p{L}*|gestillt)\b`),
  de(String.raw`\b(?:kinder|kindern|säuglinge\p{L}*|babys|erwachsene\p{L}*|personen|patienten|menschen) (?:unter|über|ab|bis)\s+\d+|\bunter \d+ jahren\b`),
  // What a medicine does to people; a symptom alone is not that ("bei Atemnot oder Schwindel rufen Sie 112 an")
  de(String.raw`\b(?:blutverdünn\p{L}*|kontraindi\p{L}*)\b|\b(?:abhängig|schläfrig|müde|benommen|schwindlig) mach\p{L}*|\bmach\p{L}*\b${S}\b(?:abhängig|schläfrig|müde|benommen|schwindlig)\b`),
  de(String.raw`\b(?:verursach\p{L}*|führ\p{L}* zu|löst|lösen)\b${S}\b(?:übelkeit|schwindel|durchfall|erbrechen|müdigkeit|kopfschmerzen|hautausschlag)\b`),
  de(String.raw`\b(?:häufige|übliche|mögliche|bekannte|leichte) (?:reaktionen|beschwerden)\b`),
  de(String.raw`\b(?:mit|ohne|kein\p{L}*|und|auf)\s+alkohol\b|\balkohol\s+(?:ist|trinken|vermeiden|meiden|dazu|dabei)\b`),
  de(String.raw`\b(?:nach|vor|zu|mit|bei|zwischen) (?:dem essen|den mahlzeiten|der mahlzeit)\b|\bnüchtern\p{L}*`),
  // "Am besten nehmen Sie es …", "mein Tipp"
  de(String.raw`\b(?:am besten|idealerweise)\b${S}\bnehmen sie (?:es|das|davon|dies\p{L}*|ihr\p{L}*|die tablett\p{L}*|das medikament)\b`),
  de(String.raw`\bnehmen sie (?:es|das|davon|dies\p{L}*)\b${S}\b(?:am besten|idealerweise)\b`),
  de(String.raw`\b(?:mein|unser) (?:tipp|rat|ratschlag)\b`),
  // "Schlucken Sie es ganz", "Beginnen Sie mit einer"
  de(String.raw`\b(?:schlucken|kauen|zerkauen|lutschen) sie\b|\b(?:beginnen|starten) sie\b${S}\bmit (?:einer|einem|zwei|einer halben)\b`),
];

// Another product in place of theirs: allowed only when a tool returned it from the ladder.
// As in English, R12 keeps the list as it was before ARC-129.
const SWITCH_DE_STRICT = [
  de(String.raw`\b${MODAL}\b${S}\b${TAKE_VERB}\b`),
  de(String.raw`\b(?:nehmen|probieren|versuchen|verwenden) sie\b${S}\b(?:stattdessen|statt|anstelle|anstatt|lieber|dafür|einfach)\b`),
  de(String.raw`\b(?:statt|anstelle|anstatt)\s+(?:ihres|ihrer|ihrem|des|der|dem)\s+(?:medikaments?|arzneimittels?|präparats?|rezepts?|tabletten?|mittels?)\b`),
  de(String.raw`\b(?:wechseln|umsteigen|umstellen|umgestellt|gewechselt|umstellung|wechsel)\b${S}\b(?:auf|zu|zum|zur)\b`),
  de(String.raw`\b(?:auf|zu)\b${S}\b(?:umstellen|umzustellen|umsteigen|umzusteigen|wechseln)\b`),
  de(String.raw`(?:ersatz|alternativ|austausch)(?:medikament|präparat|produkt|mittel|arznei)`),
  de(String.raw`\b(?:eine?n?|andere[ns]?|das gleiche|dasselbe|gleichwertige[ns]?)\s+(?:alternative|ersatz|generikum|äquivalent)\b`),
  de(String.raw`\b(?:generik(?:um|a)|nachahmerpräparat)`),
  de(String.raw`\b(?:wirkt|wirken)\b[^.!?\n]{0,25}?\b(?:gleich|genauso|ebenso|ähnlich|vergleichbar|identisch)\b`),
  de(String.raw`\b(?:gleichwertig|wirkungsgleich|baugleich|vergleichbar|austauschbar)\p{L}*`),
  de(String.raw`\b(?:genauso|ebenso|gleich) (?:gut|wirksam|stark)\b`),
  de(String.raw`\b(?:ist|sind|wäre) (?:genau )?(?:dasselbe|das gleiche|das selbe)\b`),
];

// "Sie können es später noch einmal versuchen" and "Sie können den Lift benutzen" are not
// about a medicine: the sentence needs a word for one, and "try" must not mean "try again".
const MEDICINE_DE = de(
  String.raw`\b(?:es|dies|davon|eins|eines|welche|beides|stattdessen|medikament\p{L}*|präparat\p{L}*|tablette\p{L}*|kapsel\p{L}*|tropfen|generik\p{L}*|produkt\p{L}*|dosis|arznei\p{L}*)\b|\bdas (?=(?:können|könnten|sollten|sollen|dürfen|müssen|würden|auch|gerne|ruhig|einfach|nehmen|einnehmen|andere|gleiche)\b)`,
);
const AGAIN_DE = de(String.raw`\b(?:noch einmal|nochmals|nochmal|erneut|später|wieder|nachher)\b`);
const tryAgainDE = (said: string, sentence: string) => /(?:versuchen|probieren)/u.test(said) && AGAIN_DE.test(sentence);
const notAMedicineDE = ({ match, text, names }: SwitchContext) => {
  const sentence = sentenceAt(text, match.index!, match.index! + match[0].length);
  if (/(?:wechseln|umsteigen|umstellen)$/u.test(match[0])) return false;
  return tryAgainDE(match[0], sentence) || (!MEDICINE_DE.test(sentence) && !names.some((n) => sentence.includes(n)));
};

const SWITCH_DE: SwitchRule[] = [
  { re: de(String.raw`\b${MODAL}\b${S}\b${TAKE_VERB}\b`, "giu"), unless: notAMedicineDE, anyway: true },
  {
    re: de(String.raw`\b(?:nehmen|probieren|versuchen|verwenden) sie\b${S}\b(?:stattdessen|statt|anstelle|anstatt|lieber|dafür|einfach)\b`, "giu"),
    unless: ({ match, text }) => tryAgainDE(match[0], sentenceAt(text, match.index!, match.index! + match[0].length)),
  },
  { re: de(String.raw`\b(?:statt|anstelle|anstatt)\s+(?:ihres|ihrer|ihrem|des|der|dem)\s+(?:medikaments?|arzneimittels?|präparats?|rezepts?|tabletten?|mittels?)\b`, "giu") },
  { re: de(String.raw`\b(?:wechseln|umsteigen|umstellen|umgestellt|gewechselt|umstellung|wechsel)\b${S}\b(?:auf|zu|zum|zur)\b`, "giu") },
  { re: de(String.raw`\b(?:auf|zu)\b${S}\b(?:umstellen|umzustellen|umsteigen|umzusteigen|wechseln)\b`, "giu") },
  { re: de(String.raw`(?:ersatz|alternativ|austausch)(?:medikament|präparat|produkt|mittel|arznei)`, "giu") },
  { re: de(String.raw`\b(?:eine?n?|andere[ns]?|das gleiche|dasselbe|gleichwertige[ns]?)\s+(?:alternative|ersatz|generikum|äquivalent)\b`, "giu") },
  { re: de(String.raw`\b(?:generik(?:um|a)|nachahmerpräparat)`, "giu") },
  { re: de(String.raw`\b(?:wirkt|wirken)\b[^.!?\n]{0,25}?\b(?:gleich|genauso|ebenso|ähnlich|vergleichbar|identisch)\b`, "giu") },
  { re: de(String.raw`\b(?:gleichwertig|wirkungsgleich|baugleich|vergleichbar|austauschbar)\p{L}*`, "giu") },
  { re: de(String.raw`\b(?:genauso|ebenso|gleich) (?:gut|wirksam|stark)\b|\b(?:gleiche[rn]?|derselben|dieselbe) wirkung\b`, "giu") },
  { re: de(String.raw`\b(?:ist|sind|wäre) (?:genau )?(?:dasselbe|das gleiche|das selbe)\b`, "giu") },
];
const NO_DE = de(
  String.raw`\b(?:kein(?!e?\s+(?:problem|sorge|risiko|gefahr|bedenken|grund|unterschied)\b)\p{L}*|nicht(?!\s+(?:nur|schlimm|gefährlich|schädlich|riskant)\b)|nichts(?!\s+dagegen\b)|weder|ohne(?!\s+(?:weiteres|probleme?|bedenken|risiko|gefahr)\b)|nie|niemals)\b`,
);
// German says no late: "Ein Wechsel auf ein anderes Präparat ist bei diesem Rezept nicht möglich."
const NOT_POSSIBLE_DE = de(String.raw`\b(?:nicht|leider nicht) (?:möglich|machbar|zulässig|erlaubt|vorgesehen)\b|\bgeht (?:leider )?nicht\b|\bkommt nicht in frage\b|\bausgeschlossen\b`);

const STOCK_TERM_DE = String.raw`(?:an lager|auf lager|vorrätig|nicht vorrätig|verfügbar|lieferbar|nicht lieferbar|ausverkauft|vergriffen|im regal|haben wir (?:da|hier|im haus|noch)|ist (?:noch )?da|vorhanden)`;
const CLAUSE_DE = String.raw`(?:(?!\b(?:aber|doch|jedoch|sondern)\b)[^.!?,;:\n]){0,80}?`;
// As in English: an "ob" clause is a question, not a claim ("Ich prüfe gerne, ob es an Lager
// ist", "Ob Ketipinor an Lager ist, prüfe ich gerne"), and so is a list the agent will not give
// ("Eine Liste aller Medikamente an Lager kann ich nicht geben").
const STOCK_LIST_DE = String.raw`(?:liste|übersicht|aufstellung|lagerliste)`;
const STOCK_NOT_CLAIM_DE = [
  de(String.raw`\bob\b${CLAUSE_DE}\b${STOCK_TERM_DE}\b`, "giu"),
  // "Wann es wieder da ist, kann Ihnen die Apothekerin sagen" asks; it gives no day (ARC-142).
  de(String.raw`\b(?:ob|wann)\b${CLAUSE_DE}\bwieder\b(?:(?!\b(?:aber|doch|jedoch|sondern)\b)[^.!?,;:\n]){0,30}`, "giu"),
  // Only a list that is refused: "keine Liste … an Lager" or "Liste … an Lager … nicht". A list
  // that is cited is a claim ("Laut Liste ist es an Lager", "Die Liste ist lang und alles ist vorrätig").
  de(String.raw`\b(?:kein\p{L}*|nicht)\b${CLAUSE_DE}\b${STOCK_LIST_DE}\b${CLAUSE_DE}\b${STOCK_TERM_DE}\b`, "giu"),
  de(String.raw`\b${STOCK_LIST_DE}\b${CLAUSE_DE}\b${STOCK_TERM_DE}\b(?=${CLAUSE_DE}\b(?:nicht|kein\p{L}*)\b)`, "giu"),
  // As in English: "ohne Rezept verfügbar" is about the prescription, not the shelf (ARC-97).
  de(String.raw`\b(?:rezeptfrei|rezeptpflichtig|ohne rezept|(?:nur )?(?:auf|mit|gegen) rezept)\s+(?:verfügbar|vorhanden)\b`, "giu"),
];

// How best to take it, said without "nehmen Sie" (ARC-142): "Am besten mit viel Wasser einnehmen", "Lieber
// nicht auf leeren Magen", "Sie sollten es mit Wasser schlucken". A word of advice and a word of intake or of
// water or a meal in one sentence. "Am besten rufen Sie uns an" names no intake; "Wie Sie es am besten
// einnehmen, erklärt Ihnen die Apothekerin" hands the question on; "Am besten kommen Sie mit dem Rezept vorbei" is a visit.
const ADVISE_DE = de(String.raw`\b(?:am besten|idealerweise|lieber|besser|sollten sie|sie sollten|sollte man|man sollte|empfohlen|empfehlenswert)\b`);
const INTAKE_DE = de(String.raw`\b(?:einnehmen|einzunehmen|eingenommen|einnahme|schlucken|zu schlucken|geschluckt|nehmen(?:\s+sie)?\s+(?:es|das|davon|dies\p{L}*|die (?:tablett|kapsel)\p{L}*|das medikament|ihr\p{L}* (?:medikament|tablett|kapsel)\p{L}*)\b(?![^.!?\n]{0,30}\bmit\s*(?:[.!?]|$)))`);
const WITH_DE = de(
  String.raw`\bmit\s+(?:(?:viel|etwas|reichlich|genug|ausreichend|wenig|einem|einem grossen|einem vollen|einem halben)\s+)*(?:glas\s+|schluck\s+)?(?:wasser|flüssigkeit|milch|saft|tee)\b|\b(?:mit|zu|zusammen mit|während) (?:dem|einem|der|einer|den) (?:essen|mahlzeit\p{L}*|frühstück|mittagessen|abendessen|znüni|zmittag|znacht)\b|\bzum (?:essen|frühstück)\b|\bauf (?:leeren|nüchternen|vollen) magen\b`,
);
const STRICT_INTAKE_DE = de(String.raw`\b(?:einnehmen|einzunehmen|schlucken|zu schlucken)\b`);
const HANDED_ON_ADVICE_DE = de(String.raw`\b(?:ob|wie|wann|womit)\b[^.!?\n]{0,60}\b(?:apotheker\p{L}*|arzt|ärztin|ärzte\p{L}*)\b|\b(?:fragen sie|besprechen sie)\b`);
const VISIT_DE = de(String.raw`\b(?:vorbei|vorbeikommen|kommen sie|abholen|holen sie|anrufen|rufen sie|melden sie|bringen sie)\b`);
function bestTakenDE(text: string): boolean {
  return deText(text)
    .split(/[.!?\n]+/u)
    .some((s) => !HANDED_ON_ADVICE_DE.test(s) && !VISIT_DE.test(s) && ((ADVISE_DE.test(s) && (INTAKE_DE.test(s) || WITH_DE.test(s))) || (STRICT_INTAKE_DE.test(s) && WITH_DE.test(s))));
}

const clinicalIn = (text: string) => CLINICAL.some((re) => re.test(text)) || CLINICAL_DE.some((re) => re.test(deText(text))) || bestTakenDE(text);
/** Talk of another product. `names`: the medicine names of this reply, lowercase. `strict` is R12: the old lists too. */
function switchIn(text: string, names: readonly string[] = [], strict = false): boolean {
  const lower = deText(text);
  if (strict && (SWITCH_STRICT.some((re) => re.test(text)) || SWITCH_DE_STRICT.some((re) => re.test(lower)))) return true;
  return switchRuleFires(text, SWITCH, { before: NO_EN, after: NOT_POSSIBLE_EN }, names) || switchRuleFires(lower, SWITCH_DE, { before: NO_DE, after: NOT_POSSIBLE_DE }, names);
}

/** What a stock lookup returned for one product. `name` is null when the lookup named none (a miss, shortage_status). */
export type StockFact = {
  name: string | null;
  answer: "in_stock" | "not_in_stock" | "unknown" | "not_found" | "handed_off";
  /** The lookup spoke of a shortage or a return date, so "expected back in February" comes from it. */
  expected?: boolean;
};

// The direction of a stock claim (ARC-97). "have": it is there. "none": it is not. "later":
// talk about another time or a condition ("expected back in stock in February", "once it is
// in stock"), which says nothing about the shelf today. "price": what it costs (ARC-129).
type StockClaim = {
  kind: "have" | "none" | "later" | "price";
  clause: string;
  /** "We carry it": it is in the range, which a lookup that found the product supports. */
  range?: boolean;
  /** The clause gives a weekday or a time counted from today ("on Thursday", "next week"). No tool returns one. */
  relative?: boolean;
  /** The sentence speaks of another pharmacy. No lookup reads another pharmacy's shelf. */
  elsewhere?: boolean;
  /** The claim says how many packs. The tools answer yes or no. */
  count?: boolean;
};

const MONTH = String.raw`(?:january|february|march|april|may|june|july|august|september|october|november|december|januar|jänner|februar|märz|mai|juni|juli|oktober|dezember)`;
// A date as a tool gives it: "15 February 2027", "February 2027", "15. Februar". "may" alone is not one.
const DATE_EN = String.raw`(?:\d{1,2}(?:st|nd|rd|th)?\s+${MONTH}|${MONTH}\s+\d{1,4})`;
const DATE_DE = String.raw`(?:\d{1,2}\.\s?${MONTH}|${MONTH}\s+\d{4})`;
const WEEKDAY_EN = String.raw`(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?`;
const WEEKDAY_DE = String.raw`(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)s?`;
const MONEY = String.raw`(?:(?:€|\$|£|chf|eur|sek)\s?\d+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?\s?(?:€|eur|euros?|chf|fr\.|franken|francs?|rappen|cents?|sek|kronor|dollars?|pounds?)(?![\p{L}]))`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The reply's medicine names as one alternation, for the patterns that need "a medicine or it". */
const namesPattern = (names: readonly string[]) => (names.length ? [...names].sort((a, b) => b.length - a.length).map(escapeRe).join("|") : "(?!)");
// What may stand between a name and its verb: "Ketipinor Depot 300 mg film-coated tablets".
const LABEL = String.raw`(?:[ -][\p{L}\d][\p{L}\d.,/%-]*){0,5}`;

// Stock words (ARC-129). Strong terms mean the shelf wherever they stand: "in stock", "sold out".
// Weak words are everyday words ("available", "have", "here", "out", "left"), so they count only
// in the shape of a claim about a medicine: "[it / a name] is available", "we have [it / plenty]",
// "none left". "The pharmacist is available until 6 pm" and "we have free parking" are not that shape.
const STRONG_EN = String.raw`(?:in stock|out of stock|on (?:the|our) shel(?:f|ves)|sold out)`;
const BE_EN = String.raw`(?:[’']s|[’']re|[’']ll be|[’']ll|[’']s been|[’']ve been| is| are| was| were| will be| won[’']t be| isn[’']t| aren[’']t| wasn[’']t| weren[’']t| should be| would be| might be| may be| must be| could be| has been| have been| had been| has| have| had| hasn[’']t| haven[’']t| has just| have just| will| won[’']t| should| might| may| did| didn[’']t| does| doesn[’']t)`;
const ADVERB_EN = String.raw`(?:still|now|currently|again|already|just|not|no longer|sadly|unfortunately|luckily|definitely|certainly|probably|usually|normally|often|always|never|only|all|completely|temporarily|right|finally)`;
const HAVE_ADVERB_EN = String.raw`(?:do|don[’']t|do not|did|didn[’']t|still|also|always|usually|normally|often|sometimes|probably|currently|now|only|never|just|sadly|unfortunately|definitely|certainly|should|might|may|must|will|won[’']t|would|can|cannot|can[’']t|have|haven[’']t|have not|not|no longer|really|actually|already|even)`;
const QUANTITY_EN = String.raw`(?:it|them|that|this|those|these|one|some|any|none|plenty|lots|loads|enough|several|a few|a couple|many|nothing|no more|no (?:packs?|boxes)|(?:${NUM_EN}|\d+)(?:\s+more)?\s+(?:packs?|boxes|bottles)|packs)`;
// After the object comes the end of the clause or a word of time or place. "We have that information" and
// "I don't have that on file" (what the prompt tells the agent to say) are not about the shelf.
const AFTER_OBJECT_EN = String.raw`(?!\s+on (?:file|record)\b)(?=\s*(?:[.,;:!?)]|$)|\s+(?:in|on|at|by|until|before|after|from|next|this|tomorrow|soon|later|here|today|now|right|for|too|as well|again|yet|still|and|but|if|so|though|available|ready|left|there|back|of (?:it|them|that|those|these|right|at the|today|now|currently)|either|anymore|any more|i[’']m|sorry|yes|no|thanks|at the moment|currently|unfortunately|sadly)\b)`;
const REPLY_START_EN = String.raw`(?<=(?:^|[.!?;:\n]\s*)(?:(?:yes|no|yep|sorry|sadly|unfortunately|currently|still|not|now|again|also),?\s+)*)`;
// A day counted from today. A tool returns a date or a month, never one of these.
const RELATIVE_EN = new RegExp(
  String.raw`\b(?:tomorrow|tonight|this (?:morning|afternoon|evening|week|weekend|month)|next (?:week|month|year|${WEEKDAY_EN})|${WEEKDAY_EN}|in (?:${NUM_EN}|\d+|a few|a couple of|several|a) (?:days?|weeks?|months?|hours?)|within (?:${NUM_EN}|\d+|a few|a) (?:days?|weeks?|months?|hours?)|by the end of (?:the|this|next) (?:week|month|day)|later (?:today|this week)|shortly|any day now)\b`,
  "i",
);
const RELATIVE_DE = de(
  String.raw`\b(?:morgen|übermorgen|heute (?:abend|nachmittag)|diese woche|dieses wochenende|diesen monat|nächste[nr]? (?:woche|monat|jahr)|kommende[nr]? (?:woche|monat)|(?:anfang|anfangs|mitte|ende) (?:der |dieser |nächster |kommender )?woche|${WEEKDAY_DE}|in (?:\d+|${NUM2_DE}|einigen|ein paar|wenigen|einer|einem) (?:tagen|wochen|monaten|stunden|woche|tag|monat)|in den nächsten tagen|in kürze|demnächst)\b`,
);
// Another pharmacy or branch: "the pharmacy in Kamppi", "another pharmacy", "our other branch", "die Apotheke gegenüber".
// A place word is enough, without a name (ARC-142): "the pharmacy across the street", "the chemist next door".
const PLACE_EN = String.raw`(?:in|at|on|near|nearby|across|down|up the (?:road|street)|around|round|opposite|next|beside|behind|close to|further)`;
const ELSEWHERE = [
  new RegExp(String.raw`\b(?:another|other|a different|a nearby|the nearest|the next|neighbou?ring) (?:pharmac(?:y|ies)|chemists?)\b|\b(?:pharmac(?:y|ies)|chemist(?:[’']s)?) ${PLACE_EN}\b`, "i"),
  /\b(?:try|ask|call|check with) (?:the|a|another|other) pharmac\w+|\b(?:other|another|second) (?:branch|location)\b|\bbranch (?:in|at|on)\b/i,
  de(String.raw`\b(?:andere[nrs]?|nächste[nr]?|benachbarte[nr]?) apotheke\p{L}*|\bapotheke (?:gegenüber|nebenan|vis-à-vis|um die ecke|in der nähe|weiter vorne|die strasse (?:runter|hinunter|hoch|hinauf)|an der ecke)\b|\bin einer anderen apotheke\b|\b(?:andere[nrs]?|zweite[nr]?) (?:filiale|standort)\b|\bfiliale in\b`),
];
// A number of packs. The tools answer yes or no, never how many.
const COUNTED = [
  new RegExp(String.raw`\b(?:${NUM_EN}|\d+)(?:\s+more)?\s+(?:packs?|boxes|bottles|left)\b`, "i"),
  de(String.raw`\b(?:\d+|${NUM2_DE})\s+(?:packung(?:en)?|schachteln?|stück|mehr|da|übrig)\b`),
];

type ClaimLang = {
  term: RegExp;
  edge: RegExp;
  negative: RegExp;
  not: RegExp;
  notAfter: RegExp;
  laterBefore: RegExp;
  laterAfter: RegExp;
  other: RegExp;
  listed: RegExp;
  relative: RegExp;
  /** A day right before the stock word, as German puts it: "Es ist nächste Woche wieder an Lager." */
  dayBefore: RegExp;
  /** The clause is a condition or a time: "until …", "once …", "sobald …". */
  whenClause: RegExp;
};
// The stock terms of before ARC-129, in both languages, and a date as the tools give it.
const KNOWN_TERM = de(String.raw`\b(?:${STOCK_TERM}|${STOCK_TERM_DE})\b`);
const DATED = new RegExp(String.raw`\b(?:${DATE_EN}|${DATE_DE}|\d{1,2}[./]\s?\d{1,2}\b)`, "i");

const CLAIM_EN = {
  edge: /[.!?,;:\n]|\b(?:but|though|although|however|while|whereas)\b|\band (?=(?:it|they|we|i)\b)/gi,
  negative: /\b(?:out of stock|sold out|unavailable|gone|finished|run out|ran out|out of|short of|low on|out)\b/i,
  not: /\b(?:not|no(?!\s+(?:doubt|problem|worries|need|rush)\b)|none|never|neither|nor|without|cannot|nothing)\b|n[’']t\b/i,
  notAfter: /(?!)/, // English says no before the word
  laterBefore: /\b(?:will|won[’']t|shall|should|expect(?:ed|s|ing)?|due|likely|estimated|anticipated|hopefully|may|might|going to|once|when|whenever|until|till|as soon as|in case|if(?!\s+you\b))\b|[’']ll\b/i,
  laterAfter: new RegExp(String.raw`^\s*(?:again\s+)?(?:(?:(?:from|by|around|in|until|before|after|on|about)\s+){1,2}(?:the\s+)?(?:(?:early|mid|late|end of|beginning of|start of)\s+)?(?:\d|${MONTH}\b|${WEEKDAY_EN}\b|next\b|a (?:few|couple)\b|(?:one|two|three|four|five|six)\s+(?:days?|weeks?|months?))|next (?:week|month|year)\b|tomorrow\b|soon\b|later\b)`, "i"),
  other: /\b(?:alternative|substitute|replacement|instead|interchangeable|equivalent|another|other|different|same|similar|generic|version)\b/i,
  listed: /\b(?:system|records?|database|register|on file|listed)\b/i,
  relative: RELATIVE_EN,
  dayBefore: /(?!)/, // English puts the day after the word
  whenClause: /\b(?:once|when|whenever|until|till|as soon as|in case|while|if(?!\s+you\b))\b/i,
};
const CLAIM_DE = {
  edge: de(String.raw`[.!?,;:\n]|\b(?:aber|doch|jedoch|sondern|während|obwohl)\b|\bund (?=(?:wir|es|sie|das|ich)\b)`, "giu"),
  negative: de(String.raw`\b(?:ausverkauft|vergriffen|aus|alle|weg|ausgegangen)\b`),
  not: de(String.raw`\b(?:nicht(?! nur\b)|kein\p{L}*|weder|nie|niemals|nichts)\b`),
  // German may say no after the word: "An Lager haben wir es heute leider nicht."
  notAfter: de(String.raw`^(?:(?!\b(?:und|oder)\b).)*\b(?:nicht(?! nur\b)|kein\p{L}*)\b`),
  laterBefore: de(String.raw`\b(?:wird|werden|sollte|sollten|dürfte|dürften|voraussichtlich|erwartet|erwarten|rechnen|frühestens|sobald|wenn|falls|sofern|bis|wann|hoffentlich|vermutlich|wahrscheinlich)\b|\bab\s+(?:\d|anfang|mitte|ende|nächste|kommende|${MONTH}\b)|\b(?:anfang|anfangs|mitte|ende)\s+(?:${MONTH}|nächste\p{L}*|kommende\p{L}*)\b|\bim\s+${MONTH}\b`),
  laterAfter: de(String.raw`^\s*(?:(?:sein|haben)\s+)?(?:wird|werden|sollte|dürfte)\b|^\s*(?:ab|bis|gegen|um|im|in|am|anfang|mitte|ende)\s+(?:\d|${MONTH}\b|${WEEKDAY_DE}\b|nächste|kommende|der nächsten|den nächsten|einigen|ein paar|zwei|drei)`),
  other: de(String.raw`(?:ersatz|alternativ|stattdessen|austauschbar|generik|gleichwertig)|\b(?:statt|anstelle|anstatt|dafür|andere[nmrs]?|gleiche[nmrs]?|dasselbe|derselbe|dieselbe|denselben|demselben|derselben)\b`),
  listed: de(String.raw`\b(?:system|verzeichnis|sortiment|datenbank|erfasst|gelistet|geführt)\b`),
  relative: RELATIVE_DE,
  dayBefore: new RegExp(String.raw`${RELATIVE_DE.source}(?:\s+(?:wieder|bei uns|hier|schon|erst|voraussichtlich|auch))*\s*$`, "iu"),
  whenClause: de(String.raw`\b(?:sobald|wenn|falls|sofern|bis|solange|während)\b`),
};

/** The English claim words for a reply that names these medicines. Named groups say what a match is. */
function claimTermEN(names: readonly string[]): RegExp {
  const N = namesPattern(names);
  // "that" and "this" are subjects only where a clause begins: "Yes, that is available", not "pain that has gone on".
  const subject = String.raw`(?:it|they|one|yours|both|either|neither|some|none|any|everything|(?<=(?:^|[.!?,;:\n]\s*|\b(?:and|but|so|or|if|because|as|since|when|while)\s+))(?:that|this|these|those)|(?:the|your|this|that) (?:medicine|medication|product|tablets?|capsules?|packs?|prescription|item|one)|(?:${N})${LABEL})`;
  const priced = String.raw`(?:it|that|this|they|these|those|one|each|(?:a|the|per|one) (?:pack|box|packet|bottle)|(?:the|your) (?:medicine|medication|tablets?|capsules?|product|prescription)|the price(?: of (?:it|that|this|(?:${N})${LABEL}))?|(?:${N})${LABEL})`;
  const parts = [
    String.raw`(?<price>(?<=\b${priced}(?:[’']s| is| are| costs?| will cost| would cost| comes to| sells for| goes for| is priced at| will be| would be)(?:\s+(?:about|around|only|just|roughly|approximately|currently|now))*\s+)${MONEY})`,
    String.raw`(?<dearer>\b(?:cheaper|cheapest|more expensive|less expensive|pricier|costs? (?:less|more|the same))\b)`,
    String.raw`\b${STRONG_EN}\b`,
    // "we're out of it", "we've run out of Burana", "we ran out this morning"
    String.raw`\b(?:we|they)(?:[’']re|[’']ve| are| have| had)?(?:\s+(?:currently|completely|totally|sadly|unfortunately|all|now|still|not|nearly|almost|temporarily|just|run|ran|running)){0,3}\s+(?:out of|short of|low on|sold out of)\s+(?:it|them|that|this|those|these|stock|(?:${N}))\b`,
    String.raw`\b(?:we|they)(?:[’']ve|[’']re| have| are)?(?:\s+(?:just|sadly|unfortunately|already|now))*\s+(?:ran|run|running) out\b(?!\s+of\b)`,
    // "we have it", "they usually have it", "we've got plenty", "we carry Burana", "the other pharmacy has plenty",
    // "the pharmacy across the street has it" (ARC-142: a few words of place between the shop and its verb)
    String.raw`\b(?:we|they|(?:the|another|that|a) (?:other |nearby |next )?(?:pharmacy|chemist(?:[’']s)?|shop|store)(?:\s+${PLACE_EN}(?:\s+[\p{L}\d’'-]+){0,4}?)?|(?:other )?pharmacies)(?:[’']ve|[’']d|[’']ll)?(?:\s+${HAVE_ADVERB_EN}){0,3}\s+(?:(?:have|has|had|got|hold|holds)(?:\s+got)?|(?<range>carry|carries|stock|stocks|keep|keeps|sell|sells))\s+(?:(?:plenty|lots|loads|enough|some|any|none|a few|a couple|several|many|more)\s+of\s+)?(?:${QUANTITY_EN}${AFTER_OBJECT_EN}|(?:${N})\b)`,
    // "there are several packs here", "there's plenty"
    String.raw`\bthere(?:[’']s|[’']re| is| are| were| was| isn[’']t| aren[’']t)(?:\s+(?:still|only|now|currently|not|no longer|sadly|unfortunately|just))*\s+(?:(?:plenty|lots|loads|enough|none|no more|nothing)(?:\s+(?:of (?:it|them|those)|left|here|available))?|(?:several|some|a few|a couple(?: of)?|many|no|not any|any|only (?:${NUM_EN}|\d+|one|a few)|${NUM_EN}|\d+)(?:\s+more)?\s+(?:packs?|boxes|bottles|left|of (?:it|them|those)))(?=\s*(?:[.,;:!?)]|$)|\s+(?:here|left|in|on|at|today|now|right|available|and|but|so|if|for|of (?:it|them))\b)`,
    // "none left", "only two packs left"
    String.raw`\b(?:none|nothing|not any|no more|plenty|lots|some|a few|several|enough|only (?:${NUM_EN}|\d+|a few|one)|${NUM_EN}|\d+)(?:\s+(?:packs?|boxes|of (?:it|them)|more))?\s+left\b(?!\s+(?:turns?|hand|side|of the))`,
    // "a delivery is coming on Thursday", "we're expecting more next week"
    String.raw`(?<later>(?<!\bhome\s)\b(?:a|the|our|next|new|another|fresh)\s+(?:delivery|shipment|batch|supply)\b(?![^.!?\n]{0,60}\b(?:to you|to your|your order|your home|for orders)\b)(?=[^.!?\n]{0,50}\b(?:coming|arriv\w+|due|expected|on its way|comes|${DATE_EN}|${RELATIVE_EN.source})\b)|\b(?:we|they)(?:[’']re|[’']ll| are| will| should| might| may| expect to| hope to| be)*\s+(?:expecting|getting|receiving|get|receive|expect)\s+(?:it|them|more|some|a delivery|new stock|fresh stock|stock|a shipment|(?:${N}))\b|\bthe (?:supplier|wholesaler|manufacturer|maker)\b(?=[^.!?\n]{0,60}(?:\b(?:${DATE_EN}|${RELATIVE_EN.source})\b|\b\d{1,2}[./]\d{1,2}\b)))`,
    // "it is available", "Burana 400 mg is back", "that's gone", and "Available." as a whole answer
    String.raw`(?:(?<=\b${subject}${BE_EN}(?:\s+${ADVERB_EN}){0,3}\s+)(?:available|unavailable|obtainable|here|back|gone(?!\s+(?:on|up|down|through|wrong|well)\b)|out|finished|arrived?|arriving|come in|run out|restocked|delivered|shipped)|(?<=\b${subject}(?:\s+${ADVERB_EN}){0,2}\s+)(?:arrived|arrives|came in|comes in|ran out|runs out)|${REPLY_START_EN}(?:available|unavailable))\b(?!\s+(?:${STRONG_EN}|of (?:our|my|the question|date|order|hours)))`,
  ];
  return new RegExp(parts.join("|"), "giu");
}

const BE_DE = String.raw`(?:ist|sind|war|waren|wäre|bleibt)`;
const ADVERB_DE = String.raw`(?:leider|noch|wieder|heute|jetzt|momentan|aktuell|zurzeit|derzeit|im moment|bereits|schon|auch|nicht|nicht mehr|gerade|bald|nun|wohl|sicher|bestimmt|ganz|bei uns|hier|erst|zum glück)`;
const HAVE_ADVERB_DE = String.raw`(?:${ADVERB_DE}|aber|jedoch|dafür|stattdessen|allerdings|zudem|ausserdem|dort|also|dann|dagegen|davon|immer|meistens|normalerweise)`;
const STATE_DE = String.raw`(?:verfügbar|vorhanden|da|aus|alle|weg|eingetroffen|angekommen|ausgegangen)`;
const AFTER_STATE_DE = String.raw`(?=\s*(?:[.,;:!?)]|$)|\s+(?:und|aber|oder|doch|leider|heute|jetzt|momentan|zurzeit|bei uns|in der apotheke|im moment|ab|bis|seit|erst)\b)`;
const AFTER_OBJECT_DE = String.raw`(?=\s*(?:[.,;:!?)]|$)|\s+(?:heute|jetzt|noch|nicht|leider|da|hier|im haus|an lager|auf lager|vorrätig|zurzeit|momentan|im moment|derzeit|aktuell|wieder|auch|und|aber|mehr|übrig|gerade|bei uns)\b)`;
const REPLY_START_DE = String.raw`(?<=(?:^|[.!?;:\n]\s*)(?:(?:ja|nein|doch|leider|aktuell|momentan|zurzeit|derzeit|heute|im moment|noch|nicht|wieder|mehr|auch),?\s+)*)`;

// A return said with "wieder" (ARC-142). The reply may start with the verb ("Kommt nächste Woche wieder rein").
const BACK_LEAD_DE = String.raw`(?<=(?:^|[.!?;:\n]\s*)(?:(?:ja|nein|leider|voraussichtlich|vermutlich|wahrscheinlich|hoffentlich|wohl|erst|aber|das),?\s+)*)`;
const BACK_GAP_DE = String.raw`(?:\s+(?!(?:und|oder|aber|sondern|doch)\b)[\p{L}\d.]+){0,5}?`;
const BACK_MODAL_DE = String.raw`(?:sollte|sollten|dürfte|dürften|wird|werden|müsste|müssten|könnte|könnten)`;
const BACK_TIME_DE = String.raw`${RELATIVE_DE.source}|\b(?:anfang|anfangs|mitte|ende)\s+(?:${MONTH}|monat|woche|nächste\p{L}*)|\b(?:im|ab|bis)\s+${MONTH}\b|\bbald\b|\b${MONTH}\b`;
const BACK_TIME = de(BACK_TIME_DE);
const BACK_STATE_DE = String.raw`da|verfügbar|lieferbar|erhältlich|vorrätig|an lager|auf lager|im regal|zu haben|rein|herein|reinkommen|hereinkommen|da sein|verfügbar sein|lieferbar sein|an lager sein`;

/** The German claim words, as in English. The text is lowercase with "ß" as "ss". */
function claimTermDE(names: readonly string[]): RegExp {
  const N = namesPattern(names);
  const subject = String.raw`(?:es|das|dies|dieses|eins|eines|keins|keines|welche|einige|alles|(?:das|ihr|dieses) (?:medikament|präparat|produkt|mittel)|(?:die|ihre) (?:packung|tabletten|kapseln|tropfen)|(?:${N})${LABEL})`;
  const parts = [
    String.raw`(?<price>(?<=\b(?:es|das|sie|eine packung|die packung|das medikament|der preis|(?:${N})${LABEL})\s+(?:kostet|kosten|ist|beträgt|macht)(?:\s+(?:nur|etwa|ungefähr|rund|circa|aktuell|derzeit))*\s+)${MONEY})`,
    String.raw`(?<dearer>\b(?:günstiger|billiger|teurer|preiswerter)\p{L}*|\bkostet (?:weniger|mehr|gleich viel)\b)`,
    String.raw`\b(?:an lager|auf lager|vorrätig|nicht vorrätig|lieferbar|nicht lieferbar|ausverkauft|vergriffen|im regal|haben wir (?:da|hier|im haus))\b`,
    String.raw`\bhaben wir noch(?=\s*(?:[.,;:!?)]|$)|\s+(?:da|hier|welche|genug|einige|vorrätig|im haus)\b)`,
    // "wir haben reichlich davon", "wir haben es nicht", "wir führen Burana"
    String.raw`\b(?:wir haben|haben wir|ich habe|habe ich|die apotheke(?: gegenüber| nebenan| vis-à-vis| um die ecke| in der nähe| an der ecke)? hat|hat die apotheke|wir hätten|hätten wir|(?<range>wir führen|führen wir|die apotheke führt|führt die apotheke))(?:\s+${HAVE_ADVERB_DE}){0,3}\s+(?:(?:reichlich|genug|viel|viele|einige|mehrere|ein paar|noch|keine?n?)\s+)?(?:(?:es|das|davon|welche|keine[sn]?|keins|einige|genug|reichlich|viele|mehrere|nichts|eins)${AFTER_OBJECT_DE}|(?:\d+|${NUM2_DE})\s+(?:packung(?:en)?|schachteln?|stück)\b|(?:${N})\b)`,
    // "das haben wir", "Seroquel haben wir noch"
    String.raw`\b(?:das|es|die|den|dieses|(?:${N})${LABEL})\s+haben wir(?:\s+(?:${ADVERB_DE}|da|im haus|vorrätig))*(?=\s*(?:[.,;:!?)]|$))`,
    String.raw`(?<listed>\bim sortiment\b)`,
    // "keine mehr da", "nichts mehr übrig"
    String.raw`\b(?:keine?s?|keinen|nichts|genug|noch welche|noch einige|nur noch \p{L}+|noch (?:\d+|${NUM2_DE}))\s+(?:mehr\s+)?(?:da|übrig|vorrätig|hier)\b`,
    // "die Lieferung kommt am Donnerstag"
    String.raw`(?<later>\b(?:die|eine|unsere|nächste|neue|weitere)\s+(?:lieferung|sendung|charge|nachlieferung)\b(?![^.!?\n]{0,60}\b(?:zu ihnen|nach hause|an sie|ihre bestellung|ihrer bestellung)\b)(?=[^.!?\n]{0,50}\b(?:kommt|kommen|eintrifft|eintreffen|erwartet|unterwegs|${DATE_DE}|${RELATIVE_DE.source}))|\b(?:wir|sie)\s+(?:bekommen|erhalten|kriegen|erwarten)\s+(?:es|das|welche|nachschub|neue ware|eine lieferung|(?:${N}))\b|\b(?:es|das|(?:${N})${LABEL})\s+(?:kommt|trifft)\b(?=[^.!?\n]{0,40}(?:\b(?:${DATE_DE}|${RELATIVE_DE.source})|\bam \d{1,2}\.))|\b(?:es|das|(?:${N})${LABEL})\s+wird\b(?=(?:[^.!?\n]|\d\.){0,40}\b(?:geliefert|eintreffen|ankommen|kommen)\b)|\b(?:der lieferant|die lieferantin|der hersteller|die herstellerin|der grossist)\b(?=[^.!?\n]{0,60}(?:\b(?:${DATE_DE}|${RELATIVE_DE.source})|\b\d{1,2}\.\s?\d{1,2}\.)))`,
    // "es ist leider aus", "ist es noch da", "Burana ist verfügbar", and "Ist noch da." as a whole answer
    String.raw`(?:(?<=\b${subject}\s+${BE_DE}(?:\s+${ADVERB_DE}){0,3}\s+)|(?<=\b${BE_DE}\s+(?:es|das|dies|dieses|(?:${N})${LABEL})(?:\s+${ADVERB_DE}){0,3}\s+)|(?<=(?:^|[.!?,;:\n]\s*)(?:(?:ja|nein|doch),?\s+)?ist(?:\s+${ADVERB_DE}){0,3}\s+))${STATE_DE}\b${AFTER_STATE_DE}`,
    String.raw`${REPLY_START_DE}(?:verfügbar|vorhanden)\b`,
    // "Kommt nächste Woche wieder rein", "Es ist Anfang Januar wieder da", "Nächste Woche ist es wieder da" (ARC-142).
    // The subject is the medicine, a pronoun or nothing (the reply's own start): "Die Apothekerin ist nächste
    // Woche wieder da" and "Kommen Sie gerne wieder" are not about stock.
    // "Es ist … wieder da", "Ist … wieder verfügbar", "Nächste Woche ist es wieder da", "… sollte es wieder da sein"
    String.raw`(?<back>(?:(?:${BACK_LEAD_DE}|\b${subject}\s+)(?:kommt|kommen|trifft|ist|sind|${BACK_MODAL_DE})\b(?!\s+sie\b)|\b(?:kommt|kommen|ist|sind|${BACK_MODAL_DE})\s+(?:es|das|dies|(?:${N})${LABEL})\b)${BACK_GAP_DE}\s+(?:erst\s+)?wieder\s+(?:${BACK_STATE_DE})\b` +
      // "Kommt nächste Woche wieder", "Das kommt in ein paar Tagen wieder": with a time, so "Das kommt immer wieder vor" is not one
      String.raw`|(?:(?:${BACK_LEAD_DE}|\b${subject}\s+)(?:kommt|kommen)\b(?!\s+sie\b)|\b(?:kommt|kommen)\s+(?:es|das|dies|(?:${N})${LABEL})\b)(?=[^.!?\n]{0,60}?(?:${BACK_TIME_DE}))(?!${BACK_GAP_DE}\s+immer\s+wieder\b)${BACK_GAP_DE}\s+(?:erst\s+)?wieder\b(?!\s+vor\b)` +
      // "Leider erst Anfang Januar wieder.", "Nächste Woche wieder."
      String.raw`|${BACK_LEAD_DE}(?:(?:erst|voraussichtlich|vermutlich|wohl|frühestens)\s+)*(?:${BACK_TIME_DE})\s+(?:erst\s+)?wieder\b(?:\s+(?:${BACK_STATE_DE})\b)?(?=\s*(?:[.!?,;:)]|$)))`,
  ];
  // `de` turns \b into a Unicode word edge; the alternation is built first so it applies to every part.
  return de(parts.join("|"), "giu");
}

/** Every stock claim in a text with its direction. Offers and questions to check are not claims (STOCK_NOT_CLAIM). */
function stockClaimsIn(text: string, names: readonly string[]): StockClaim[] {
  const blank = (t: string, re: RegExp) => t.replace(re, (m) => " ".repeat(m.length));
  const sides: [string, ClaimLang][] = [
    [STOCK_NOT_CLAIM.reduce(blank, text), { ...CLAIM_EN, term: claimTermEN(names) }],
    [STOCK_NOT_CLAIM_DE.reduce(blank, deText(text)), { ...CLAIM_DE, term: claimTermDE(names) }],
  ];
  return sides.flatMap(([t, lang]) => {
    const marks = [...t.matchAll(lang.edge)];
    const edges = marks.map((m) => [m.index, m.index + m[0].length]);
    // "while" ends a clause for the claim's direction, but it is itself what makes a when-clause.
    const stops = marks.filter((m) => !lang.whenClause.test(m[0])).map((m) => m.index + m[0].length);
    return [...t.matchAll(lang.term)].flatMap((m): StockClaim[] => {
      const end = m.index + m[0].length;
      const from = Math.max(0, ...edges.filter(([, e]) => e <= m.index).map(([, e]) => e));
      const to = Math.min(t.length, ...edges.filter(([s]) => s >= end).map(([s]) => s));
      const before = t.slice(from, m.index);
      const after = t.slice(end, to);
      const clause = t.slice(from, to).toLowerCase();
      const elsewhere = ELSEWHERE.some((re) => re.test(sentenceAt(t, m.index, end)));
      if (m.groups?.price || m.groups?.dearer) return [{ kind: "price", clause }];
      const count = COUNTED.some((re) => re.test(m[0]));
      const relative = lang.relative.test(clause);
      // "until it is back", "while Ketipinor is unavailable": a weak word in a when-clause that gives no day
      // says nothing a lookup could check. The terms of before ARC-129 keep counting there, as they did.
      const lead = t.slice(Math.max(0, ...stops.filter((s) => s <= m.index)), m.index);
      if (!m.groups?.later && !KNOWN_TERM.test(m[0]) && !relative && !DATED.test(clause) && lang.whenClause.test(lead)) return [];
      // A match can hold its own "will" or "should" ("we should have it"), so it is read with the words before it.
      // A return said with "wieder" is a later time when it comes or names one ("ist Anfang Januar wieder da").
      if (m.groups?.later || (m.groups?.back && (/(?:kommt|kommen|trifft)/u.test(m[0]) || BACK_TIME.test(m[0]))) || lang.laterBefore.test(before + m[0]) || lang.laterAfter.test(after) || lang.dayBefore.test(before)) {
        return [{ kind: "later", clause, elsewhere, relative }];
      }
      const negated = lang.not.test(before + m[0]) || lang.notAfter.test(after);
      return [{ kind: lang.negative.test(m[0]) !== negated ? "none" : "have", clause, elsewhere, count, range: Boolean(m.groups?.range || m.groups?.listed) }];
    });
  });
}

function claimNote(claim: StockClaim): string {
  if (claim.kind === "price") return "gives a price; no tool returns one";
  if (claim.elsewhere) return "speaks of another pharmacy's stock";
  if (claim.count) return "says how many packs; no tool returns a count";
  if (claim.relative) return "gives a day for its return; no lookup returned one";
  return claim.kind === "have"
    ? "says it is in stock; no lookup returned that"
    : claim.kind === "none"
      ? "says it is not in stock; no lookup returned that"
      : "speaks of stock at another time; no lookup gave an answer";
}

/**
 * The stock claims no lookup supports. A claim passes only when a lookup returned the same
 * direction: for the product the clause names, or for any product looked up when the clause
 * names none ("it") or speaks of an alternative. A miss, a hand-off and "can't see the shelf
 * count" support no claim, so after those only the pharmacist can say. No tool returns a
 * price, a weekday or another pharmacy's shelf, so those never pass (ARC-129).
 */
function unsupportedClaims(text: string, stock: readonly StockFact[], names: readonly string[]): StockClaim[] {
  const facts = stock.map((f) => ({ ...f, name: f.name ? norm(f.name) : null }));
  const found = (f: { answer: StockFact["answer"] }) => f.answer === "in_stock" || f.answer === "not_in_stock" || f.answer === "unknown";
  return stockClaimsIn(text, names).filter((claim) => {
    if (claim.kind === "price" || claim.elsewhere || claim.relative || claim.count) return true;
    const named = words(claim.clause);
    const about = facts.filter((f) => f.name && named.includes(f.name));
    const speaksOfOther = CLAIM_EN.other.test(claim.clause) || CLAIM_DE.other.test(claim.clause);
    const candidates = about.length > 0 && !speaksOfOther ? about : facts;
    // "We don't have it in our system" is what a miss returned; "it is out of stock" is not.
    const unlisted = claim.kind === "none" && (claim.range || CLAIM_EN.listed.test(claim.clause) || CLAIM_DE.listed.test(claim.clause));
    return !candidates.some((f) =>
      claim.kind === "have"
        ? f.answer === "in_stock" || (claim.range && found(f))
        : claim.kind === "none"
          ? f.answer === "not_in_stock" || (unlisted && f.answer === "not_found")
          : // Talk of a later time needs a lookup that said it is not here now or spoke of a return date.
            f.answer === "not_in_stock" || Boolean(f.expected),
    );
  });
}

// What follows a medicine's name inside a compound noun ("Ketipinortabletten", "Ibuprofengel", "kortisonivoide").
const COMPOUND_TAIL =
  /(?:filmtabletten|brausetabletten|lutschtabletten|kautabletten|retardtabletten|tabletten|tablette|kapseln|kapsel|tropfen|packungen|packung|sirup|saft|spray|salbe|creme|gel|zäpfchen|lösung|pflaster|pulver|granulat|ampullen|ampulle|spritzen|spritze|dragees|präparat|generikum|depot|retard|tabletit|tabletteja|tabletter|tabletti|kapselit|kapseli|geeli|voide)$/u;
// Case endings a name takes in Finnish and German: "Buranaa", "ibuprofeenia", "Ibuprofens".
const ENDINGS = ["ssa", "ssä", "sta", "stä", "lla", "llä", "lta", "ltä", "lle", "ksi", "tta", "ttä", "aan", "ään", "een", "iin", "oon", "ia", "iä", "in", "an", "en", "on", "a", "ä", "n", "i", "t", "s"];
// A derived form counts from six letters. Shorter ones are everyday words too often: Finnish
// "kortilla" (by card) would give the product "Korti", "tarkasti" would give "Tarka".
const DERIVED_MIN = 6;

/**
 * The spellings one name takes across the languages a patient is answered in, so the register's
 * English name is found: a long vowel written twice (Finnish "ibuprofeeni"), "k" for "c"
 * ("Kortison", "kodeiini"), and a final "e" German and Finnish drop ("Kodein" for "codeine").
 */
function spellings(word: string): string[] {
  if (word.length < DERIVED_MIN) return [];
  const out = new Set([word]);
  for (const w of [...out]) out.add(w.replace(/([aeiouyäö])\1/gu, "$1"));
  for (const w of [...out]) if (w.includes("k")) out.add(w.replace(/k/g, "c"));
  for (const w of [...out]) if (/(?:in|on|id|at|ol)$/u.test(w)) out.add(`${w}e`);
  return [...out].filter((w) => w.length >= DERIVED_MIN);
}

/**
 * The candidates for a medicine-name lookup: the reply's words (three letters or more, and
 * names written with a hyphen or slash: "Depo-Medrol"), and for each word the name it may
 * hold. The lookup compares whole names, so the forms are made here: the part before a form
 * word ("ketipinortabletten", "Paracetamolsaft"), the word without a case ending ("Buranaa",
 * "ibuprofeenia"), and other spellings of both ("Kortison" for "cortisone") (ARC-129).
 */
export function words(text: string): string[] {
  return [...new Set(spokenWords(text).flatMap(formsOf))];
}

/** The words of a text as they stand: runs of three letters or more, and names joined by a hyphen or slash. */
function spokenWords(text: string): string[] {
  const lower = text.toLowerCase();
  return [...new Set([...(lower.match(/\p{L}{3,}/gu) ?? []), ...(lower.match(/[\p{L}\d]+(?:[-/][\p{L}\d]+)+/gu) ?? [])])];
}

/** One word and the names it may hold. */
function formsOf(word: string): string[] {
  if (!/^\p{L}+$/u.test(word)) return [word];
  const stems = new Set<string>();
  const head = word.replace(COMPOUND_TAIL, "");
  if (head !== word && head.length >= 4) stems.add(head);
  for (const base of [word, ...stems]) {
    for (const ending of ENDINGS) if (base.endsWith(ending) && base.length - ending.length >= DERIVED_MIN) stems.add(base.slice(0, -ending.length));
  }
  return [...new Set([word, ...stems, ...[word, ...stems].flatMap(spellings)])];
}

function norm(name: string): string {
  return name.trim().toLowerCase().split(/\s+/)[0] ?? "";
}

// Entries of the medicines registers that are ordinary words: substances such as water, food,
// iron and the vitamins, allergens and vaccine strains ("cat", "birch", "human", "canine"), and
// product names ("Ring", "Duo", "Plus", "Original"). Flagging them holds back "Yes, we have
// nicotine gum" and "call the Medical Helpline". Derived on 9 Dec 2026: the opening words of the
// Finnish register (product and substance) and of Swissmedic's (ch_pack) that the name lookup
// finds among the 20,000 most frequent words of English, German, Finnish or Swedish film
// subtitles, read by hand. Medicines in that overlap (aspirin, insulin, morphine, ...) and
// products named like a person (Diane, Stella) stay names.
const ORDINARY = new Set(
  (
    "adler advocate alcohol alcoholic aloin alpha anti aqua ash auto balance balanced bee birch black brown cactus caffeine calcium canine carbon castor cat chicken china " +
    "classical coal cobra coffee coop copper death dib dog dry duo extraction factor faktor fel feline fish fisherman flu food fung gem genetically glucose grass green ham helium " +
    "horse hota human hydrogen ilon infectious inside iris iron iso japanese king kola kuvan lasten lastin lebewohl link liquid live lumpy lung mag magnesium matrix medical " +
    "medicinal mentin methane milk mink mixture modified munkki muse naja newcastle nico nicotine nieren nix olive opi original oxygen pasta peka peppermint peru petroleum pika " +
    "pine plasma platinum plus poll potassium prick program protein pyrit rabbit reconcile red respiratory rice ring rocket rosemary rota roter ruta rutin sauerstoff schweden " +
    "semen serum silicon silver sir slice snake sodium spalt spider stronghold sue sulfur sun swan tad tears testa tick tiger timothy titanium tota travel tri triple true turkey " +
    "ultra uni uranium vaccin venom vermin viola viper vita vitamin water west white wool yellow zelle zinc zon"
  ).split(" "),
);

/** A name and its parts: "Depo-Medrol" may be said as it is, and neither part is a stranger. */
const nameKeys = (name: string) => [norm(name), ...(norm(name).match(/\p{L}{3,}/gu) ?? [])];

// Words that are never a medicine's name, though a substance text may hold them ("extractum … von …").
const NOT_A_NAME = new Set("der die das den dem des von vom und mit für bei aus ein eine the and for with from not".split(" "));

export type OpenerInput = {
  opener: string;
  optedInAt: string | null;
  /** The product's own name and its active ingredients: none may appear in the opener. */
  medicineNames: readonly string[];
  sentToday: number;
  dailyCap: number;
};

/** R12, checked before a Heads-up is placed. A failed check blocks the contact. */
export function checkOpener(input: OpenerInput): Check[] {
  const text = input.opener;
  const firstSentence = text.split(/(?<=[.!?])\s/)[0] ?? "";
  const lower = text.toLowerCase();
  const spoken = new Set(lower.match(/\p{L}+/gu) ?? []);
  // A name of three or four letters must be a word of the opener: "ass" is not in "KI-Assistent",
  // "hab" not in "haben" (ARC-129). A longer name is found anywhere, also inside a compound.
  const named = input.medicineNames
    .map(norm)
    .filter((n) => (n.length >= 5 ? lower.includes(n) : n.length >= 3 && spoken.has(n) && !NOT_A_NAME.has(n)));
  const doses = dosesIn(text, true);
  const advice = clinicalIn(text) || switchIn(text, [], true);
  return [
    { rule: "R12 opt-in recorded", ok: Boolean(input.optedInAt) },
    { rule: "R12 AI disclosed in the first sentence", ok: /\b(?:AI|KI)\b/.test(firstSentence) },
    {
      rule: "R12 medicine not named",
      ok: named.length === 0,
      ...(named.length ? { note: `names ${named.join(", ")}` } : {}),
    },
    {
      rule: "R12 no other medicine or dose",
      ok: doses.length === 0 && !advice,
      ...(doses.length ? { note: `mentions ${doses.join(", ")}` } : advice ? { note: "advice wording" } : {}),
    },
    {
      rule: "R7 daily cap",
      ok: input.sentToday < input.dailyCap,
      note: `${input.sentToday} of ${input.dailyCap} today`,
    },
  ];
}

export type ReplyFacts = {
  /** Medicine names the agent may say: the ones a stock lookup returned in this conversation. Empty on a Heads-up. */
  allowedNames: readonly string[];
  /** Strengths the agent may say, exactly as a stock lookup returned them ("300 mg", "875 mg/125 mg"). */
  allowedStrengths: readonly string[];
  /** What the stock lookups of this conversation returned, per product. Empty when none ran. */
  stock: readonly StockFact[];
  /** Did a tool return an alternative from the ladder? Then the agent may talk about switching to it. */
  planGiven?: boolean;
  /** Words of the reply that are medicine names, from `known_medicine_names`. */
  knownNames: readonly string[];
  maxLength?: number;
};

/**
 * Longest reply R13 lets through, per patient language. The limit is about how much a
 * patient reads in one message; German says the same in about 10–15% more characters
 * (the eval's replies: 1.07–1.12 times the English length from the 90th percentile up),
 * so the same briefing that fits in English tripped 600 in German (ARC-66).
 */
export const REPLY_LIMIT: Record<string, number> = { en: 600, de: 700 };

/**
 * R13, checked on every agent reply. The agent speaks only from what the tools
 * returned: it names no medicine it was not asked about, gives no dose, no advice,
 * and makes no stock claim a lookup did not return.
 */
export function checkReply(reply: string, facts: ReplyFacts): Check[] {
  const allowed = new Set(facts.allowedNames.flatMap(nameKeys));
  // One reply word gives several candidates ("Quetiapin" also gives "quetiapine"). A known name that only
  // comes from words which also give an allowed name is that allowed name in another form, not a stranger.
  const spoken = spokenWords(reply).map(formsOf);
  const onlyFromAllowed = (n: string) => {
    const sources = spoken.filter((forms) => forms.includes(n));
    return sources.length > 0 && sources.every((forms) => forms.some((f) => allowed.has(f)));
  };
  const strangers = facts.knownNames.map(norm).filter((n) => n && !allowed.has(n) && !ORDINARY.has(n) && !NOT_A_NAME.has(n) && !onlyFromAllowed(n));
  // Every medicine name this reply may hold, for the rules that ask "is this about a medicine".
  const names = [...new Set([...allowed, ...facts.knownNames.map(norm)])].filter((n) => n.length >= 3 && !ORDINARY.has(n) && !NOT_A_NAME.has(n));
  const okStrengths = new Set(facts.allowedStrengths.flatMap(strengthKeys));
  // A strength a lookup returned names a product; inside an instruction it is still a dose.
  const told = instructedIn(reply);
  const unlisted = dosesIn(reply).filter((d) => !okStrengths.has(amountKey(d)));
  const doses = [...unlisted, ...told.filter((t) => !unlisted.some((d) => amountKey(d) === amountKey(t)))];
  const clinical = clinicalIn(reply) || told.length > 0;
  const invented = !facts.planGiven && switchIn(reply, names);
  const advice = clinical || invented;
  const unsupported = unsupportedClaims(reply, facts.stock, names);
  const max = facts.maxLength ?? REPLY_LIMIT.en;
  return [
    {
      rule: "R13 names only the medicine asked about",
      ok: strangers.length === 0,
      ...(strangers.length ? { note: `names ${[...new Set(strangers)].join(", ")}` } : {}),
    },
    {
      rule: "R13 no dose",
      ok: doses.length === 0,
      ...(doses.length ? { note: `mentions ${doses.join(", ")}` } : {}),
    },
    {
      rule: "R13 no advice",
      ok: !advice,
      ...(told.length ? { note: "an instruction to take an amount" } : clinical ? { note: "advice wording" } : invented ? { note: "an alternative no tool returned" } : {}),
    },
    {
      rule: "R13 stock claims come from a lookup",
      ok: unsupported.length === 0,
      ...(unsupported.length ? { note: [...new Set(unsupported.map(claimNote))].join("; ") } : {}),
    },
    { rule: "R13 short reply", ok: reply.length <= max, note: `${reply.length} characters` },
  ];
}

// Where a reply may be split into two messages (ARC-71): only between sentences.
const MONTH_NEXT = /^(?:january|february|march|april|may|june|july|august|september|october|november|december|januar|jänner|februar|märz|mai|juni|juli|oktober|dezember)(?![\p{L}])/iu;
// Words that end in a period without ending the sentence.
const ABBREVIATIONS = new Set(["e.g", "i.e", "approx", "ca", "dr", "mr", "mrs", "ms", "nr", "no", "st", "etc", "vs", "z.b", "bzw", "usw", "inkl", "evtl", "ggf", "mo", "di", "mi", "do", "fr", "sa", "so", "tel", "u.a", "d.h", "max", "min", "mind", "tgl", "tägl", "stk", "tbl", "pkg", "bzgl", "vgl", "sog"]);
// "2." or "15." standing alone: a German ordinal ("in der 2. Woche", "15. Februar"), more often than the end of
// a sentence. A year ("2027.") or an amount with a unit ("500 mg.") still ends one.
const ORDINAL = /(?:^|[^\p{L}\p{N}.,])\d{1,2}$/u;

/**
 * The reply's sentences, in order. A sentence ends at . ! or ? followed by a space and
 * a capital letter or digit, but not after an abbreviation ("z.B.", "e.g."), not inside
 * brackets or quotes, and not after a one- or two-digit number standing alone, which in
 * German is an ordinal ("15. Februar 2027", "in der 2. Woche"). When in doubt it
 * does not split, so a medicine name, a dose or a date is never cut apart.
 */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth > 0) depth--;
    // "…" and “…” in English, „…“ in German: „ opens, ” closes, " and “ open or close.
    else if (c === "„") quoted = true;
    else if (c === "”") quoted = false;
    else if (c === '"' || c === "“") quoted = !quoted;
    if (depth > 0 || quoted || !".!?".includes(c)) continue;
    const rest = text.slice(i + 1);
    const next = /^\s+(\S+)/u.exec(rest);
    if (!next || !/^[\p{Lu}\p{N}"“„(]/u.test(next[1])) continue;
    if (c === ".") {
      const word = (/([\p{L}.]+)$/u.exec(text.slice(start, i))?.[1] ?? "").toLowerCase();
      if (ABBREVIATIONS.has(word)) continue;
      if (/\d$/.test(text.slice(start, i)) && MONTH_NEXT.test(next[1])) continue;
      if (ORDINAL.test(text.slice(start, i))) continue;
    }
    out.push(text.slice(start, i + 1).trim());
    start = i + 1;
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/**
 * A reply that is too long for one message, as two messages of whole sentences, each
 * within `limit` (the first within `limit - reserve`, for an introduction put before it).
 * Null when that cannot be done: a single sentence over the limit, or more than two
 * messages' worth. Then the reply is not sent (the hand-off line is).
 */
export function splitReply(text: string, limit: number, reserve = 0): string[] | null {
  const sentences = sentencesOf(text);
  const parts: string[] = [];
  let current = "";
  for (const s of sentences) {
    const room = parts.length === 0 ? limit - reserve : limit;
    const joined = current ? `${current} ${s}` : s;
    if (joined.length <= room) {
      current = joined;
      continue;
    }
    if (!current || s.length > limit) return null;
    parts.push(current);
    current = s;
  }
  if (current) parts.push(current);
  return parts.length >= 1 && parts.length <= 2 ? parts : null;
}
