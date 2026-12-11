// The assistant's number check. Shortcast promises that every number it shows is one it worked out, so an answer
// may only use numbers that are in this turn's tool results, the conversation or the system prompt. Numbers are
// compared by value, so "61 %" and "61%", "6,5" and "6.5", or "02" and "2" count as the same.

const NUMBER = /\d+(?:[.,]\d+)?/g;

export function numbersIn(text: string): number[] {
  return (text.match(NUMBER) ?? []).map((n) => Number(n.replace(",", ".")));
}

/** The numbers in `reply` that none of `sources` contains, each once, in the order they appear. */
export function unbacked(reply: string, sources: readonly string[]): number[] {
  const known = new Set(sources.flatMap(numbersIn));
  return [...new Set(numbersIn(reply))].filter((n) => !known.has(n));
}
