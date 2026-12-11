// How many rows of a long list show before the rest fold under "Show n more" (components/show-more.tsx).
// `keep` is how many at the top need action and always show; at least `min` show; and a fold that would hide only a
// few rows is not worth a click, so then the whole list shows.
export function keepRows(total: number, keep = 0, min = 6) {
  const n = Math.max(keep, min);
  return total - n <= 3 ? total : n;
}
