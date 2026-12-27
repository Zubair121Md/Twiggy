export type SortBy = "rating" | "price" | "eta" | "spice";

type Rankable = { rating: number; price: number; eta_minutes: number; spice_level: number };

export function compareBy(sortBy: SortBy, a: Rankable, b: Rankable) {
  if (sortBy === "price") return a.price - b.price || b.rating - a.rating;
  if (sortBy === "eta") return a.eta_minutes - b.eta_minutes || b.rating - a.rating;
  if (sortBy === "spice") return b.spice_level - a.spice_level || b.rating - a.rating;
  return b.rating - a.rating || a.price - b.price;
}

export function searchTokens(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
}

/** True when every query word starts a word of the name, so "biryanis" finds "Veg Dum Biryani". */
export function nameMatches(name: string, tokens: string[]) {
  const words = searchTokens(name);
  return tokens.every((token) => words.some((word) => (/^\d+$/.test(token) ? word === token : word.startsWith(token))));
}

/** "Masala Dosa (Large)" and "Masala Dosa (Regular)" are the same dish in two sizes. */
export function baseName(name: string) {
  return name.replace(/ \((Regular|Special|Large|Combo)\)$/, "");
}
