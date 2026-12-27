import { mealPeriod } from "../clock";
import type { Diet } from "../types";

export type ParsedRequest = {
  ambiguous: boolean;
  clarify: string | null;
  dishQuery: string | null;
  cuisine: string | null;
  restaurantQuery: string | null;
  maxPrice: number | null;
  maxEta: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  quantity: number | null;
  wantsUsual: boolean;
  track: boolean;
  cancel: boolean;
  clearCart: boolean;
  affirm: boolean;
  deny: boolean;
  editTwo: boolean;
  lessSpicySwap: boolean;
  refusedDish: string | null;
};

const CUISINES: Record<string, string> = {
  chinese: "Chinese",
  "south indian": "South Indian",
  dosa: "South Indian",
  idli: "South Indian",
  "north indian": "North Indian",
  biryani: "Biryani",
  dessert: "Desserts",
  sweets: "Desserts",
  seafood: "Seafood",
  healthy: "Healthy",
  "street food": "Street Food",
  chaat: "Street Food",
};

const DISH_HINTS = [
  "paneer biryani",
  "chicken biryani",
  "egg fried rice",
  "fried rice",
  "prawn curry",
  "butter chicken",
  "masala dosa",
  "gulab jamun",
  "chilli paneer",
  "kadai paneer",
  "paneer butter masala",
  "paneer",
  "biryani",
  "dosa",
  "idli",
];

export function isAffirmative(text: string) {
  return /^(yes|yep|yeah|ya|haan|ha|ok|okay|confirm|place( it| the order)?|go ahead|theek hai|kar do|sure|please place)\b/i.test(
    text.trim(),
  );
}

export function isNegative(text: string) {
  return /^(no|nah|nope|mat|cancel|stop|don't|do not)\b/i.test(text.trim());
}

export function parseRequest(text: string, diet: Diet): ParsedRequest {
  const raw = text.trim();
  const lower = raw.toLowerCase();
  const affirm = isAffirmative(raw);
  const deny = isNegative(raw);
  const track = /\b(track|where is|status of|order status)\b/.test(lower);
  const cancel = /\bcancel\b/.test(lower) && !deny;
  const clearCart = /\b(clear|empty)\b.*\bcart\b|\bcart\b.*\b(clear|empty)\b/.test(lower);
  const wantsUsual = /\b(usual|same as last|again)\b/.test(lower);
  const editTwo = /\b(make it two|make that two|two of (those|them|it)|do teen|do)\b/.test(lower) && !/\bfor two\b/.test(lower);
  const lessSpicySwap = /\b(less spicy|milder|swap|instead)\b/.test(lower);

  const priceMatch = lower.match(/(?:under|below|less than|upto|up to|within)\s*₹?\s*(\d{2,5})/) || lower.match(/₹\s*(\d{2,5})/);
  const etaMatch = lower.match(/(\d{1,3})\s*(?:min|mins|minutes)/);
  const qtyMatch =
    lower.match(/\b(\d{1,2})\s+(?:paneer|chicken|plates?|orders?|biryani)/) ||
    lower.match(/\bfor\s+(\d{1,2}|two|three|four)\b/) ||
    lower.match(/\border\s+(\d{1,2})\b/);

  let quantity: number | null = null;
  if (qtyMatch) {
    const token = qtyMatch[1];
    quantity = token === "two" ? 2 : token === "three" ? 3 : token === "four" ? 4 : Number(token);
  } else if (/\bfor two\b/.test(lower)) quantity = 2;

  let cuisine: string | null = null;
  for (const [hint, name] of Object.entries(CUISINES)) {
    if (lower.includes(hint)) {
      cuisine = name;
      break;
    }
  }

  let dishQuery: string | null = null;
  for (const hint of DISH_HINTS) {
    if (lower.includes(hint)) {
      dishQuery = hint;
      break;
    }
  }

  const restaurantMatch = raw.match(/\bfrom\s+([A-Za-z0-9' ]{3,40})/i);
  const restaurantQuery = restaurantMatch?.[1]?.replace(/\b(whatever|they|recommend).*$/i, "").trim() || null;

  const minSpice = /\bspicy\b/.test(lower) ? 4 : null;
  const maxSpice = /\b(light|mild|less spicy|not spicy)\b/.test(lower) ? 2 : null;
  const maxPrice = priceMatch ? Number(priceMatch[1]) : null;
  const maxEta = etaMatch ? Number(etaMatch[1]) : null;

  const vague =
    /^(something nice|hungry|kuch|help|hi|hello|hey)\b/.test(lower) ||
    lower === "something" ||
    lower === "order something" ||
    lower.length < 4;
  const noSignal =
    !dishQuery &&
    !cuisine &&
    !restaurantQuery &&
    !maxPrice &&
    !maxEta &&
    !minSpice &&
    !maxSpice &&
    !quantity &&
    !wantsUsual &&
    !track &&
    !cancel &&
    !affirm &&
    !editTwo &&
    !lessSpicySwap &&
    !/\b(lunch|dinner|breakfast|jain|vegetarian|dessert)\b/.test(lower);

  let clarify: string | null = null;
  let ambiguous = false;
  if (vague || (noSignal && !affirm && !deny)) {
    ambiguous = true;
    const meal = mealPeriod();
    clarify = `What should I look for — a dish, a cuisine, or a budget? If it helps, it's ${meal} time in your city, and I can stay ${diet === "nonveg" ? "open to anything" : diet}.`;
  }

  let refusedDish: string | null = null;
  if (/\bprawn|shrimp|crab\b/.test(lower)) refusedDish = "shellfish";
  if (/\begg\b/.test(lower) && diet !== "nonveg" && diet !== "eggetarian") refusedDish = "egg";
  if (/\begg fried rice\b/.test(lower)) refusedDish = "egg";

  return {
    ambiguous,
    clarify,
    dishQuery,
    cuisine,
    restaurantQuery,
    maxPrice,
    maxEta,
    minSpice,
    maxSpice,
    quantity,
    wantsUsual,
    track,
    cancel,
    clearCart,
    affirm,
    deny,
    editTwo,
    lessSpicySwap,
    refusedDish,
  };
}
