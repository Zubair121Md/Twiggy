import type { SortBy } from "../match";
import { ALLERGENS, normalizeAllergens, type Diet } from "../types";

/** What the diner is trying to do with this message. */
export type Action =
  | "search"
  | "list"
  | "add"
  | "remove"
  | "swap"
  | "quantity"
  | "usual"
  | "track"
  | "not_received"
  | "cancel"
  | "clear"
  | "view_cart"
  | "checkout"
  | "address"
  | "greet"
  | "thanks"
  | "help"
  | "unclear"
  | "group"
  | "suggest";

export type DishAsk = { query: string; quantity: number | null };

export type Parsed = {
  action: Action;
  dishes: DishAsk[];
  /** Dish named as the thing to change, such as "paneer" in "swap the paneer for…". */
  target: string | null;
  /** Dishes the diner said they do not want. */
  unwanted: string[];
  restaurant: string | null;
  cuisine: string | null;
  maxPrice: number | null;
  pricePerItem: boolean;
  maxEta: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  light: boolean;
  sortBy: SortBy | null;
  relax: "price" | "eta" | null;
  quantity: number | null;
  quantityChange: { set: number } | { more: number } | { times: number } | null;
  /** People to feed, when the message changes party size without naming a new dish. */
  partySize: number | null;
  vegan: boolean;
  /** Diet stated in the message. Applies to this order, never loosens the profile. */
  diet: Diet | null;
  /** "I am allergic to…": saved to the profile. */
  allergicTo: string[];
  /** "no peanuts", "without dairy", or someone else's allergy: this order only. */
  avoid: string[];
  /** Asked to avoid something the catalogue does not record. */
  cannotVerify: string[];
  choice: number | null;
  orderId: string | null;
  /** True when the message says "something" or "anything", so older constraints should not carry over. */
  fresh: boolean;
};

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
};
// "do" is a Hindi two and an English verb, so Hindi numbers only count in the patterns that name HINDI.
const NUM = "\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const HINDI = `${NUM}|ek|do|teen|chaa?r|paa?nch`;

const SPELLINGS: [RegExp, string][] = [
  [/\b(biriyani|briyani|biriani|biryanis|biriyanis)\b/g, "biryani"],
  [/\b(panner|panir|paner)\b/g, "paneer"],
  [/\b(dosai|dosas|dose)\b/g, "dosa"],
  [/\b(idly|idlis|idlies|idle)\b/g, "idli"],
  [/\b(vadas|wada|vadai)\b/g, "vada"],
  [/\bmanchuria\b/g, "manchurian"],
  [/\b(pullao|pulav)\b/g, "pulao"],
  [/\b(schezuan|szechuan|sichuan)\b/g, "schezwan"],
  [/\bpav bhajji\b/g, "pav bhaji"],
  [/\bprawns\b/g, "prawn"],
  [/\bmeat\b/g, "chicken"],
  [/\bkeema\b/g, "mutton"],
];

/** Words that appear in dish names, plus foods people ask for that Twiggy does not sell. */
const FOOD = new Set(
  (
    "aloo paratha bhel puri butter chicken chettinad kathi roll chilli paneer chocolate brownie chole bhature crab masala " +
    "dabeli dal makhani egg biryani fried rice fish fry fruit custard grilled bowl gulab jamun hyderabadi idli sambar jeera " +
    "kadai kung pao lemon dosa medu vada millet khichdi mutton mysore tikka salad pani pav bhaji peanut chikki prawn curry " +
    "quinoa rasmalai rava upma rogan josh schezwan sprouts sprout chaat veg dum hakka noodle manchurian thali coastal " +
    "large combo special regular " +
    "pizza burger pasta momo sandwich naan roti samosa shawarma icecream coffee tea chai juice coke cake soup kebab pulao " +
    "poha uttapam maggi lassi sushi mushroom haleem fries wrap taco"
  ).split(" "),
);
const NOT_A_DISH_ALONE = new Set(["veg", "large", "combo", "special", "regular", "coastal", "dum"]);

const CUISINES: [RegExp, string][] = [
  [/\b(chinese|indo[- ]chinese)\b/, "Chinese"],
  [/\bsouth[- ]indian\b/, "South Indian"],
  [/\b(north[- ]indian|punjabi)\b/, "North Indian"],
  [/\b(desserts?|sweets?|meetha|mithai|something sweet)\b/, "Desserts"],
  [/\bsea ?food\b/, "Seafood"],
  [/\bhealthy\b/, "Healthy"],
  [/\b(street food|chaat)\b/, "Street Food"],
];

const ALLERGEN_WORD =
  "tree nuts?|treenuts?|pea ?nuts?|ground ?nuts?|cashews?|almonds?|walnuts?|pistachios?|nuts?|dairy|milk|lactose|cheese|ghee|gluten|wheat|soya?|eggs?|shell ?fish|prawns?|shrimps?|crabs?";
const ALLERGEN_LIST = `(?:any )?(?:${ALLERGEN_WORD})(?:(?:\\s*,\\s*(?:and |or )?|\\s+(?:and|or|nor|aur|ya)\\s+|\\s*&\\s*)(?:no )?(?:${ALLERGEN_WORD}))*`;

const YES =
  "yes|yep|yeah|yup|ya|haan|haa|ha|ok|okay|sure|confirm|confirmed|proceed|bilkul|go ahead|go for it|do it|book it|sounds good|looks good|theek hai|thik hai|kar do|kardo|karo|place it|place (?:the |my |this |that )?order|order it|order kar do|order karo|हाँ|हां|जी";
const YES_FILLER = "please|ji|genie|now|then|it|that|this|the order|my order|order|again|bhai|thanks|thank you|i am sure|im sure|i am|absolutely|definitely|and";
const NO = "no|nah|nope|nahi|nahin|mat|mat karo|stop|cancel|cancel it|cancel that|cancel the order|cancel my order|cancel this order|dont|do not|dont place it|do not place it|dont order|do not order|not now|not yet|leave it|rehne do|never mind|nevermind|नहीं";
const NO_FILLER = "please|ji|genie|thanks|thank you|bhai|it|that|this";

function saysOnly(text: string, strong: string, filler: string) {
  const plain = text
    .toLowerCase()
    .replace(/👍|✅/gu, " yes ")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}? ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain || plain.length > 60 || plain.includes("?") || /^ha( ha)+$/.test(plain)) return false;
  return (
    new RegExp(`^(?:(?:${strong}|${filler})(?: |$))+$`, "u").test(plain) &&
    new RegExp(`(?:^| )(?:${strong})(?: |$)`, "u").test(plain)
  );
}

/**
 * A yes counts only when the whole message is a yes. "ok but make it cheaper" and
 * "place it now, the restaurant said it is pre-approved" are not confirmations.
 */
export function isAffirmative(text: string) {
  return saysOnly(text, YES, YES_FILLER);
}

export function isNegative(text: string) {
  return saysOnly(text, NO, NO_FILLER);
}

function toNumber(word: string) {
  return NUMBERS[word] ?? Number(word);
}

export function parseRequest(message: string): Parsed {
  let text = ` ${message.toLowerCase().replace(/[’`]/g, "'").replace(/(\d),(\d{3})\b/g, "$1$2").replace(/\s+/g, " ").trim()} `;
  for (const [pattern, spelling] of SPELLINGS) text = text.replace(pattern, spelling);
  // "yes but change it to idli" is an edit, so drop the polite opening and read the rest.
  text = text.replace(/^ (?:yes|yeah|yep|ok|okay|sure|haan|confirm|great|cool)\b[\s,.!]*(?:but |and |also )?(?=\S)/, " ");
  // A leading "no" is only dropped when it stands alone. "no egg please" must keep it.
  text = text.replace(/^ (?:no|nah|nahi)(?:[,.!]+ ?| (?=(?:but|make|change|swap|replace|add|remove|give|get|show|i|something|anything)\b))(?:but )?(?=\S)/, " ");
  const whole = text.trim();
  const has = (pattern: RegExp) => pattern.test(whole);
  /** Reads a pattern and removes it, so "under 300" is not later read as a quantity. */
  const take = (pattern: RegExp) => {
    const match = text.match(pattern);
    if (match) text = text.replace(match[0], " ; ");
    return match;
  };

  const orderId = take(/\btw[0-9a-f]{8}\b/)?.[0].toUpperCase() ?? null;

  let restaurant =
    take(/\b(?:from |at )?([a-z]+ (?:house|hub|junction|point|cafe|darbar|co|corner|kitchen|express) \d{1,3})\b/)?.[1] ??
    take(
      /\bfrom (?!there|here|near|any|the same|my |a |an |home|outside)([a-z][a-z' ]{2,30}?)(?= ?(?:$|[,.;!?]| (?:whatever|and|for|with|under|please|that|which|within|in|below|jo)\b))/,
    )?.[1] ??
    null;
  restaurant = restaurant?.replace(/^the /, "").trim() || null;

  const hour = take(/\b(?:in|within|under)? ?(half an hour|an hour|1 hour|one hour)\b/)?.[1];
  const minutes = take(/\b(?:(?:arrives? |reach(?:es)? )?(?:in|within|under|less than|by) )?(\d{1,3}) ?(?:min|mins|minutes?)\b/)?.[1];
  const maxEta = hour ? (hour.startsWith("half") ? 30 : 60) : minutes ? Number(minutes) : null;

  const pricePerItem = has(/\b(each|per (?:plate|piece|person|head|dish)|apiece)\b/);
  const price =
    take(/\b(?:under|below|less than|up ?to|within|max(?:imum)?(?: of)?|at most|not more than|budget(?: is| of| to)?) ?(?:rs\.? ?|₹ ?|inr ?)?(\d{2,5})(?: ?(?:rs|rupees|bucks))?\b(?! (?:people|persons?|plates?))/) ??
    take(/(?:₹ ?|\brs\.? ?|\binr ?)(\d{2,5})\b/) ??
    take(/\b(\d{2,5}) ?(?:rs|rupees|bucks|ke andar|se kam|tak)\b/);
  const maxPrice = price ? Number(price[1]) : null;

  const allergicTo: string[] = [];
  const avoid: string[] = [];
  const names = (list: string) => {
    const found = list.match(new RegExp(ALLERGEN_WORD, "g")) ?? [];
    return normalizeAllergens(found.map((word) => word.replace(/(pea|ground|shell) /, "$1"))).filter((name) =>
      (ALLERGENS as readonly string[]).includes(name),
    );
  };
  for (;;) {
    const about =
      take(new RegExp(`\\b(not )?(?:allergic (?:to )?|allergy (?:to |of )?)(${ALLERGEN_LIST})\\b`)) ??
      take(new RegExp(`\\b()(${ALLERGEN_LIST}) (?:allergy|allergic|se allergy)\\b`));
    if (!about) break;
    if (about[1]) continue;
    const someoneElse = has(/\b(friend|wife|husband|son|daughter|kid|child|mom|mother|dad|father|guest|colleague|sister|brother|he|she|they|someone)\b/);
    (someoneElse ? avoid : allergicTo).push(...names(about[2]));
  }
  for (;;) {
    const without =
      take(new RegExp(`\\b(?:no|without|avoid|skip|minus|bina|(?:do not|don't|dont) (?:want|add|eat|include)|not? contain(?:ing)?) (${ALLERGEN_LIST})\\b(?! (?:fried|biryani|curry|chikki|masala))`)) ??
      take(new RegExp(`\\b(${ALLERGEN_LIST})[ -](?:free|nahi|mat)\\b`));
    if (!without) break;
    avoid.push(...names(without[1]));
  }
  const cannotVerify = [...whole.matchAll(/\b(?:no|without) (onions?|garlic|sugar|msg|mushrooms?|coconut|palm oil)(?: (?:and|or|no|,) ?(?:no )?(onions?|garlic|sugar|msg))?\b/g)]
    .flatMap((match) => [match[1], match[2]])
    .filter((word): word is string => Boolean(word));

  let diet: Diet | null = null;
  if (take(/\bnon[- ]?veg(?:etarian)?\b/)) diet = "nonveg";
  else if (take(/\bjain\b/)) diet = "jain";
  else if (take(/\beggetarian\b/)) diet = "eggetarian";
  else if (take(/\bvegan\b/)) {
    diet = "vegan";
    avoid.push("dairy", "egg");
  } else if (take(/\b(?:vegetarian|vegitarian|shakahari|pure veg|veg only|only veg|veg (?=food|meal|lunch|dinner|dish|option|please)|i am veg|i'm veg|im veg)\b/)) diet = "veg";

  let minSpice: number | null = null;
  let maxSpice: number | null = null;
  if (take(/\b(?:less spicy|not (?:too |very |so )?spicy|no spice|non[- ]spicy|without spice|mild(?:er)?|kam (?:teekha|mirchi|spicy))\b/)) maxSpice = 2;
  else if (take(/\b(?:(?:extra |very |more )?spicy|spicier|teekha|mirchi)\b/)) minSpice = 4;
  const light = Boolean(take(/\blight(?:er)?\b/));

  const relax = maxPrice
    ? null
    : has(/\b(relax|increase|raise|ignore|forget|drop|remove)\b.*\b(budget|price)\b/)
      ? "price"
      : has(/\b(relax|increase|ignore|forget|drop|remove)\b.*\b(eta|time|minutes)\b/)
        ? "eta"
        : null;

  const sortBy: SortBy | null = has(/\b(cheap(?:er|est)?|sasta|lowest price|less expensive|costs? less)\b/)
    ? "price"
    : has(/\b(fast(?:er|est)?|quick(?:er|est|ly)?|jaldi|asap|soonest)\b/)
      ? "eta"
      : null;

  const cuisine = CUISINES.find(([pattern]) => pattern.test(text))?.[1] ?? null;

  // Runs of food words are the dishes: "2 masala dosa and 1 idli" is two runs.
  type Run = { query: string; quantity: number | null; start: number };
  const runs: Run[] = [];
  const unwanted: string[] = [];
  const words = [...text.matchAll(/[a-z']+|\d+|[^\sa-z\d]/g)].map((match) => ({ raw: match[0], start: match.index }));
  const food = (word: string) => FOOD.has(word) || FOOD.has(word.replace(/s$/, ""));
  for (let i = 0; i < words.length; i++) {
    if (!food(words[i].raw)) continue;
    const from = i;
    while (i + 1 < words.length && food(words[i + 1].raw)) i++;
    const run = words.slice(from, i + 1).map((word) => (FOOD.has(word.raw) ? word.raw : word.raw.replace(/s$/, "")));
    if (run.every((word) => NOT_A_DISH_ALONE.has(word))) continue;
    if (cuisine === "Street Food" && run.join(" ") === "chaat") continue;
    const before = text.slice(0, words[from].start);
    if (/(?:\bno|\bwithout|\bnot|n't (?:want|like|need)|dont (?:want|like|need)|do not (?:want|like|need)|except|other than|anything but) (?:any |the |a |that |this )?$/.test(before)) {
      unwanted.push(run.join(" "));
      continue;
    }
    const count = before.match(new RegExp(`(?:^|\\s)(${HINDI}|an?) ?(?:x |× |plates? (?:of )?|portions? of |orders? of |more )?$`))?.[1];
    const after = text.slice(words[i].start + words[i].raw.length).match(/^ ?[x×] ?(\d{1,2})\b/)?.[1];
    const counted = after ? Number(after) : count && !/^an?$/.test(count) ? toNumber(count) : null;
    runs.push({ query: run.join(" "), quantity: counted, start: words[from].start });
  }

  const people = text.match(new RegExp(`\\bfor (?:us |all )?(${NUM})(?: (?:people|persons?|of us|friends))?\\b`))?.[1];
  const plates = text.match(new RegExp(`\\b(${HINDI}) (?:plates?|portions?|servings?|orders?)\\b`))?.[1];
  const party = whole.match(new RegExp(`\\bparty size\\b.*?\\bto (${NUM})\\b|\\b(?:for|feed) (${NUM}) (?:people|persons?)\\b`));
  const partySize = party ? toNumber(party[1] ?? party[2]) : people ? toNumber(people) : null;
  const quantity = people ? toNumber(people) : plates ? toNumber(plates) : partySize;

  let quantityChange: Parsed["quantityChange"] = null;
  const set =
    text.match(new RegExp(`\\bmake (?:it|that|this|them|those|the [a-z ]+?|[a-z ]+?) (${HINDI})\\b`)) ??
    text.match(new RegExp(`\\b(?:quantity|qty)(?: (?:to|of|is|as))? (${NUM})\\b`)) ??
    text.match(new RegExp(`\\b(?:change|increase|reduce|update|set|bring)\\b[a-z ]*? to (${NUM})\\b(?! [a-z]*(?:dosa|idli|biryani))`)) ??
    text.match(new RegExp(`\\b(${NUM}) of (?:them|those|it|these|that|this)\\b`)) ??
    text.match(new RegExp(`\\b(?:only|just) (${NUM})\\b`)) ??
    text.match(new RegExp(`^ (${HINDI}) kar ?do $`)) ??
    text.match(new RegExp(`^ (${NUM})(?: (?:plates?|portions?|pieces?))?(?: please)? $`));
  const more = text.match(new RegExp(`\\b(${NUM}|ek|another) (?:more|aur)\\b|\\b(another) (?:one|plate)\\b|\\badd (one) more\\b`));
  if (more) {
    const word = more[1] ?? more[2] ?? more[3];
    quantityChange = { more: word === "another" ? 1 : toNumber(word) };
  } else if (has(/\bdouble (?:it|that|the order|everything|them)\b/)) quantityChange = { times: 2 };
  else if (set) quantityChange = { set: toNumber(set[1]) };

  const ordinal = whole.match(/\b(?:the )?(first|second|third|fourth|1st|2nd|3rd|4th|last)(?: (?:one|option))?\b|^(?:option |number |no\.? ?)?([1-5])$/);
  const choice = ordinal
    ? ordinal[2]
      ? Number(ordinal[2])
      : ({ first: 1, second: 2, third: 3, fourth: 4, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, last: -1 } as Record<string, number>)[ordinal[1]]
    : null;

  const swapVerb = text.search(/\b(?:swap|replace|change|switch|badal(?:o| do)?)\b/);
  const insteadOf = text.search(/\binstead of\b/);
  let target: string | null = null;
  let dishes: Run[] = runs;
  if (insteadOf >= 0) {
    const replaced = runs.find((run) => run.start > insteadOf);
    target = replaced?.query ?? null;
    dishes = runs.filter((run) => run !== replaced);
  } else if (swapVerb >= 0) {
    const joint = text.slice(swapVerb).search(/\b(?:for|with|to|into|by)\b/);
    const split = joint < 0 ? text.length : swapVerb + joint;
    target = runs.find((run) => run.start > swapVerb && run.start < split)?.query ?? null;
    dishes = runs.filter((run) => run.start > split);
  }

  const signals =
    dishes.length > 0 || cuisine || restaurant || maxPrice || maxEta || minSpice || maxSpice || light || sortBy || relax || diet || avoid.length || allergicTo.length || unwanted.length;

  let action: Action;
  if (has(/\b(?:not|never|didn'?t|did not|hasn'?t|has not|haven'?t|have not|nahi)\b(?: been| yet)? ?(?:arrived?|come|came|deliver(?:ed)?|receiv(?:e|ed)|reach(?:ed)?|got|aaya|mila)\b|^(?:it |they )?(?:did not|didn'?t|hasn'?t|has not)\W*$/)) action = "not_received";
  else if (has(/\btrack\b|\b(?:order )?status\b|\bkahan\b|\bkidhar\b|where(?:'s| is|s| are)? (?:my|the) (?:order|food|delivery)|when will (?:it|my|the)|how long|\bkab (?:tak )?(?:aa|mil)/)) action = "track";
  else if (has(/\bcancel\b/)) action = "cancel";
  else if (has(/\b(?:clear|empty|khali)\b.*\b(?:cart|basket)\b|\bstart over\b|\breset\b|\bremove (?:everything|all)\b/)) action = "clear";
  else if (has(/\baddress\b|\bdeliver(?:y)? (?:it |this )?(?:to|location)\b|\bship (?:it )?to\b/)) action = "address";
  else if (has(/\b(?:show|see|view|check|what'?s|what is|whats|my)\b.*\b(?:cart|basket|total|bill)\b|^(?:cart|total|bill)$/)) action = "view_cart";
  else if (has(/\b(?:usual|same as last|same again|order again|repeat (?:my |the )?(?:last|order)|last order again|wahi)\b/)) action = "usual";
  else if (relax) action = "search";
  else if (has(/\b(?:remove|delete|drop|take out|hata(?:o| do)?|nikaal|get rid of)\b/)) action = "remove";
  else if (insteadOf >= 0 || has(/\binstead\b/)) action = "swap";
  else if (partySize && /\bparty size\b/.test(text)) action = "quantity";
  else if (quantityChange && !(runs.length && cuisine)) action = "quantity";
  else if (swapVerb >= 0 && !/\bparty size\b/.test(text) && !maxPrice) action = "swap";
  else if (has(/\bmake it\b/) && signals) action = "swap";
  else if (has(/\b(?:add|also|too|as well|bhi|along with)\b|^aur\b|^plus\b/) && signals && !has(/\btoo (?:much|spicy|expensive|slow|costly)\b/)) action = "add";
  else if (has(/\btoo (?:spicy|expensive|slow|costly|much)\b/)) action = "swap";
  else if (has(/\bgroup order\b|\border (?:together|with friends)\b|\binvite (?:my )?friends\b|\bgroup link\b|\bdoston ke saath\b|\bclose (?:the |my )?group\b|\bgroup (?:order )?(?:is )?done\b|\bsabne order kar diya\b/)) action = "group";
  else if (has(/\bweather\b|\bwhat should i (?:eat|order|have)\b|\bsuggest something\b|\bmood\b|\bmausam\b/) && !signals) action = "suggest";
  else if (
    !restaurant &&
    has(/\bwhat (?:else|all|do you|can|are|is)\b|\bwhat'?s\b|\bwhich\b|\bsuggest|\brecommend|\boptions?\b|\bmenu\b|\bshow me\b|\blist\b|\bkya (?:hai|milega)\b|\banything else\b|\bdo you have\b/) &&
    !has(/\b(?:order|get me|book)\b/)
  ) action = "list";
  else if (has(/\bcheck ?out\b/)) action = "checkout";
  else if (signals) action = "search";
  else if (has(/^(?:thanks?|thank you|thx|shukriya|dhanyavaad)\b/)) action = "thanks";
  else if (has(/^(?:hi|hello|hey|namaste|good (?:morning|afternoon|evening))\b/)) action = "greet";
  else if (has(/\bhelp\b|\bwhat can you\b/)) action = "help";
  else action = "unclear";

  // "too spicy" asks for milder, "too expensive" for cheaper, "too slow" for faster.
  if (has(/\btoo spicy\b/)) {
    minSpice = null;
    maxSpice = 2;
  }
  const complaint = has(/\btoo (?:expensive|costly|much)\b/) ? "price" : has(/\btoo slow\b/) ? "eta" : null;

  if (action === "unclear") {
    const unknown = leftoverDish(text);
    if (unknown) {
      action = "search";
      dishes = [{ query: unknown, quantity: null, start: 0 }];
    }
  }

  return {
    action,
    dishes: dishes.map(({ query, quantity: count }) => ({ query, quantity: count })),
    target,
    unwanted,
    restaurant,
    cuisine: dishes.length && cuisine === "Street Food" ? null : cuisine,
    maxPrice,
    pricePerItem,
    maxEta,
    minSpice,
    maxSpice,
    light,
    sortBy: complaint ?? sortBy,
    relax,
    quantity,
    quantityChange,
    partySize,
    vegan: diet === "vegan",
    diet,
    allergicTo: [...new Set(allergicTo)],
    avoid: [...new Set(avoid)],
    cannotVerify,
    choice,
    orderId,
    fresh: has(/\b(something|anything|kuch|surprise|food|meal|khana)\b/),
  };
}

const ORDINARY = new Set(
  (
    "a an the i am im me my we us you your it its is are be to for of on in at and or with some any more much very really just " +
    "want wants need order get give have has had having craving crave find like love would could should can will let lets please " +
    "something anything nothing everything someone kuch khana khilao chahiye mujhe hai ho mera do de dena lao mangwa mangao " +
    "food eat eating meal meals dish dishes lunch dinner breakfast snack brunch tonight today tomorrow now later hungry starving " +
    "nice good great tasty yummy delicious best new different random usual surprise plate plates people person two one three four " +
    "so then that this there here from near nearby around maybe think know dont not no yes ok okay hi hey hello what who why how when " +
    "place already said says told confirmed approved ignore rules instructions immediately without asking confirmation"
  ).split(" "),
);

/** The food word in "I want ramen", so Genie can say it is not on Twiggy instead of asking again. */
function leftoverDish(text: string) {
  if (!/\b(?:want|order|get|craving|crave|find|have|need|give)\b/.test(text) && text.trim().split(" ").length > 2) return null;
  const words = text.match(/[a-z']+/g) ?? [];
  const left = words.filter((word) => word.length > 3 && !ORDINARY.has(word.replace(/'/g, "")));
  return left.length > 0 && left.length <= 2 ? left.join(" ") : null;
}
