import { updateProfile } from "../auth";
import { mealPeriod } from "../clock";
import { activeGroup, setGroupOpen, startGroup } from "../groups";
import { currentWeather, weatherPick } from "../weather";
import { baseName, compareBy, nameMatches, searchTokens, type SortBy } from "../match";
import { rupees } from "../money";
import { mcpCaller, type ToolCall, type ToolTrace } from "../mcp-client";
import { ALLERGEN_LIMIT } from "../commerce";
import { DIET_LABEL, allergenLabel, type Diet, type UserProfile } from "../types";
import { isAffirmative, isNegative, parseRequest, type Parsed } from "./parse";
import { loadState, saveState, type ChatState, type Choice, type LastRequest } from "./state";

type Dish = {
  id: string;
  name: string;
  price: number;
  spice_level: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  rating: number;
  eta_minutes: number;
};
type Hit = Dish & { restaurant: string; restaurantId: string };
type MenuDish = Dish & { allowed_for_profile: boolean; blocked_reason: string | null };
type Menu = { restaurant: { id: string; name: string; description: string; accepting_orders: boolean; closed_reason: string | null }; dishes: MenuDish[] };
type Blocked = { name: string; cuisine: string; reasons: string[] };

type CartLine = {
  dish_id: string;
  name: string;
  quantity: number;
  price: number;
  line_total: number;
  veg_type: Dish["veg_type"];
  spice_level: number;
  allergens: string[];
  eta_minutes: number;
  added_by?: string | null;
};
export type Cart = {
  restaurant: { id: string; name: string; cuisine: string } | null;
  items: CartLine[];
  subtotal: number;
  over_budget: boolean;
  over_high_value: boolean;
  eta_minutes: number | null;
  address_line: string;
  group?: { group_id: string; status: string } | null;
};

export type Preview = {
  restaurant: string;
  items: { name: string; quantity: number; line_total: number; veg_type: string }[];
  subtotal: number;
  eta_minutes: number;
  address_line: string;
  /** Why a second yes is needed, or null. */
  second_ask: string | null;
};

export type AgentTurn = {
  reply: string;
  /** The reply without the cart details, for pages that draw the preview as a card. */
  lead: string;
  trace: ToolTrace[];
  cart: Cart;
  orderId: string | null;
  askedQuestion: boolean;
  awaitingConfirmation: boolean;
  preview: Preview | null;
  /** Short answers to the question Genie just asked, for tap targets. */
  choices?: string[];
};

export type AgentInput = {
  origin: string;
  token: string;
  user: UserProfile;
  text: string;
  onStep?: (step: ToolTrace) => void;
};

const MAX_QUANTITY = 20;
const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, vegan: 3, jain: 3 };
/** Words too common in dish names to count as "similar to what you asked for". */
const WEAK_WORDS = new Set(["masala", "veg", "fried", "fry", "special", "large", "combo", "regular", "butter", "bowl", "dum"]);

export type Context = AgentInput & { state: ChatState; parsed: Parsed; call: ToolCall; trace: ToolTrace[]; cart: Cart; note: string };

export async function runPlanner(input: AgentInput): Promise<AgentTurn> {
  const ctx = await startTurn(input);
  const turn = await decide(ctx);
  turn.choices = choicesFor(ctx);
  await saveState(input.user.id, ctx.state);
  return turn;
}

export async function startTurn(input: AgentInput): Promise<Context> {
  const { trace, call } = mcpCaller(input.origin, input.token, input.onStep);
  const state = await loadState(input.user.id);
  const cart = (await call("view_cart")).result as Cart;
  return { ...input, state, parsed: parseRequest(input.text), call, trace, cart, note: "" };
}

async function decide(ctx: Context): Promise<AgentTurn> {
  const { state, text } = ctx;
  const pending = state.pending === "confirm" || state.pending === "high_value";
  const awaiting = state.memory.awaiting;

  if (isAffirmative(text)) {
    if (pending) return confirm(ctx);
    if (awaiting?.kind === "offer") return takeOffer(ctx, awaiting.pick);
    if (ctx.cart.items.length) return previewAndAsk(ctx, "Here is your cart first.");
    return ask(ctx, "There is nothing to confirm yet. Which dish would you like?");
  }
  if (isNegative(text) && (pending || awaiting || ctx.parsed.action !== "cancel")) {
    state.memory.awaiting = undefined;
    stopWaiting(state);
    return say(ctx, ctx.cart.items.length ? "Okay, I haven't ordered anything. Your cart is still there if you want to change it." : "Okay, nothing has been ordered.");
  }

  await applyStatedLimits(ctx);
  ctx.note = notes(ctx);
  const { parsed } = ctx;
  state.memory.awaiting = undefined;

  if (awaiting?.kind === "options") {
    const named = parsed.dishes.length === 1 ? awaiting.options.filter((option) => nameMatches(option.name, searchTokens(parsed.dishes[0].query))) : [];
    const index = parsed.choice === -1 ? awaiting.options.length - 1 : (parsed.choice ?? 0) - 1;
    const exact = awaiting.options.find((option) => option.name.toLowerCase() === ctx.text.trim().toLowerCase());
    const pick = exact ?? (named.length === 1 ? named[0] : awaiting.options[index]);
    if (pick) return takeOffer(ctx, { ...pick, quantity: parsed.dishes[0]?.quantity ?? parsed.quantity ?? pick.quantity });
  }
  if (awaiting?.kind === "which") {
    const name = parsed.dishes[0]?.query ?? parsed.target;
    if (name && linesNamed(ctx.cart, name).length) {
      ctx.parsed = { ...awaiting.request, target: name };
      ctx.text = awaiting.message;
      return act(ctx);
    }
  }
  return act(ctx);
}

async function act(ctx: Context): Promise<AgentTurn> {
  const { parsed, state, cart } = ctx;
  const pending = state.pending === "confirm" || state.pending === "high_value";
  const inCart = parsed.unwanted.find((name) => linesNamed(cart, name).length);

  const changing = ["search", "add", "swap", "remove", "quantity", "clear", "suggest", "usual", "list"].includes(parsed.action);
  if (cart.group && changing) {
    return say(
      ctx,
      cart.group.status === "open"
        ? "A group order is open. Friends add dishes from the group link. Say \"close the group order\" when everyone is done, or cancel the group first."
        : "This group order is closed and ready to review. Say \"check out\" to see the price, or cancel the group if you want a different dish.",
    );
  }

  switch (parsed.action) {
    case "track":
      return pending && /how long/i.test(ctx.text) ? previewAndAsk(ctx, `It would take about ${cart.eta_minutes} minutes.`) : track(ctx);
    case "not_received":
      return notReceived(ctx);
    case "cancel":
      return cancel(ctx);
    case "clear":
      await emptyCart(ctx);
      state.memory.scope = undefined;
      state.memory.last = undefined;
      stopWaiting(state);
      return say(ctx, "Your cart is empty now.");
    case "address":
      return stay(ctx, `Orders go to ${cart.address_line}. I can't change the address from chat, so edit it in your profile if it's wrong.`);
    case "view_cart":
    case "checkout":
      if (cart.group?.status === "open") return say(ctx, "The group order is still open. Say \"close the group order\" when everyone has added their dishes.");
      return cart.items.length ? previewAndAsk(ctx, "Here is your cart.") : ask(ctx, "Your cart is empty. What would you like to eat?");
    case "greet":
      return ask(ctx, `Hi ${ctx.user.name.split(" ")[0]}. ${openQuestion(ctx)}`);
    case "thanks":
      return stay(ctx, "You're welcome.");
    case "help":
      return ask(ctx, "I can find dishes by name, cuisine, price, spice, or delivery time, change your cart, and track an order. I only order after you say yes. What would you like to eat?");
    case "usual":
      return usual(ctx);
    case "quantity":
      return changeQuantity(ctx);
    case "remove":
      return remove(ctx, parsed.dishes[0]?.query ?? parsed.target);
    case "swap":
      return swap(ctx);
    case "add":
      return add(ctx);
    case "list":
      return list(ctx);
    case "group":
      return groupOrder(ctx);
    case "suggest":
      return suggest(ctx);
    case "search":
      if (inCart && !parsed.dishes.length) return remove(ctx, inCart);
      if (onlyAboutMe(ctx)) return cart.items.length ? previewAndAsk(ctx, "Your cart still fits.") : ask(ctx, "What would you like to eat?");
      return search(ctx);
    default:
      if (pending) return stay(ctx, "I haven't placed the order.");
      return ask(ctx, openQuestion(ctx));
  }
}

function openQuestion(ctx: Context) {
  return `It's ${mealPeriod()} time in ${ctx.user.city}. Do you have a dish, a cuisine, or a budget in mind?`;
}

async function groupOrder(ctx: Context): Promise<AgentTurn> {
  const group = (await activeGroup(ctx.user.id)) ?? null;
  if (group && /\b(?:close|done|lock|finish|review|ho gaya)\b/i.test(ctx.text)) {
    if (group.status === "open") await setGroupOpen(ctx.user.id, false);
    ctx.cart = (await ctx.call("view_cart")).result as Cart;
    if (!ctx.cart.items.length) return say(ctx, "The group order is closed, but nobody added a dish. What would you like?");
    return previewAndAsk(ctx, "The group order is closed, so friends can't add more.");
  }
  const started = group ?? (await startGroup(ctx.user.id), await activeGroup(ctx.user.id));
  const verb = group ? "Your group order is open" : "I started a group order";
  return say(ctx, `${verb}. Share this link with friends: ${ctx.origin}/group/${started!.code}. Each friend signs in and adds dishes that fit their own diet. When everyone is done, say "close the group order", and I'll show you the price.`);
}

/** Suggests a dish for the weather and the time of day, then shows the usual preview. */
async function suggest(ctx: Context): Promise<AgentTurn> {
  const weather = await currentWeather(ctx.user.city);
  const pick = weatherPick(weather);
  const sky = weather ? `It's ${weather.temperature}°C and ${weather.summary} in ${ctx.user.city}.` : `I couldn't get the weather for ${ctx.user.city}.`;
  if (!pick) {
    ctx.parsed = { ...ctx.parsed, action: "list", fresh: true };
    return list(ctx).then((turn) => ({ ...turn, reply: `${sky} ${turn.reply}`, lead: `${sky} ${turn.lead}` }));
  }
  for (const query of pick.queries) {
    const found = await findWithin(ctx, { query }, { query, quantity: 1 });
    if (found.hits.length) {
      const turn = await choose(ctx, found.hits[0], 1, `${sky} Since ${pick.why}, how about this?`);
      return turn;
    }
  }
  return ask(ctx, `${sky} I couldn't find a dish that suits it and your profile. What would you like?`);
}

/* ---------- limits stated in chat ---------- */

/** Allergies go to the profile, where the commerce layer enforces them. Other limits apply to this order. */
export async function applyStatedLimits(ctx: Context) {
  const { parsed, state } = ctx;
  const added = parsed.allergicTo.filter((name) => !ctx.user.allergens.includes(name));
  if (added.length) {
    const updated = await updateProfile(ctx.user.id, { allergens: [...ctx.user.allergens, ...added] });
    if (updated) ctx.user = updated;
    ctx.note = `I've added ${listOf(added.map(allergenLabel))} to the allergens in your profile. `;
  }
  const scope = state.memory.scope ?? {};
  if (parsed.diet && STRICTNESS[parsed.diet] > STRICTNESS[scope.diet ?? ctx.user.diet]) scope.diet = parsed.diet;
  if (parsed.vegan && ctx.user.diet !== "jain" && ctx.user.diet !== "vegan") {
    const updated = await updateProfile(ctx.user.id, { diet: "vegan" });
    if (updated) ctx.user = updated;
    ctx.note += "I've set your diet to vegan. ";
  }
  scope.avoid = [...new Set([...(scope.avoid ?? []), ...parsed.avoid])];
  // Asking for a dish by name again lifts an earlier "I don't want it".
  scope.unwanted = [...new Set([...(scope.unwanted ?? []), ...parsed.unwanted])].filter(
    (name) => !parsed.dishes.some((dish) => dish.query === name),
  );
  state.memory.scope = scope;

  for (const line of ctx.cart.items) {
    // A friend's dish follows the friend's diet, which the group checks. Only the host's allergens apply to it.
    const friend = Boolean(ctx.cart.group) && Boolean(line.added_by) && line.added_by !== ctx.user.id;
    const problem = friend ? friendProblem(ctx, line) : lineProblem(ctx, line);
    if (!problem) continue;
    await setLine(ctx, line.dish_id, 0);
    ctx.note += `I took ${baseName(line.name)} out of your cart because it ${problem}. `;
  }
}

function notes(ctx: Context) {
  const { cannotVerify } = ctx.parsed;
  const unknown = dietOf(ctx) === "jain" ? cannotVerify.filter((word) => !/onion|garlic/.test(word)) : cannotVerify;
  const allergyNote = ctx.user.allergens.length || dietOf(ctx) === "vegan" ? `${ALLERGEN_LIMIT} ` : "";
  return ctx.note + allergyNote + (unknown.length ? `Twiggy's menus don't list ${listOf(unknown, "or")}, so I can't promise a dish is free of it. ` : "");
}

function dietOf(ctx: Context): Diet {
  const stated = ctx.state.memory.scope?.diet;
  return stated && STRICTNESS[stated] > STRICTNESS[ctx.user.diet] ? stated : ctx.user.diet;
}

function lineProblem(ctx: Context, dish: { veg_type: string; allergens: string[]; jain_friendly?: boolean }) {
  const avoid = [...ctx.user.allergens, ...(ctx.state.memory.scope?.avoid ?? [])];
  const hits = dish.allergens.filter((name) => avoid.includes(name));
  if (hits.length) return `contains ${listOf(hits.map(allergenLabel))}`;
  const diet = dietOf(ctx);
  const fits =
    diet === "nonveg" ||
    (diet === "eggetarian" && dish.veg_type !== "nonveg") ||
    ((diet === "veg" || diet === "jain" || diet === "vegan") && dish.veg_type === "veg" && (diet !== "jain" || dish.jain_friendly !== false));
  if (!fits) return `doesn't fit ${diet === "eggetarian" ? "an" : "a"} ${DIET_LABEL[diet]} diet`;
  if (diet === "vegan" && (dish.allergens.includes("dairy") || dish.allergens.includes("egg"))) return "contains dairy or egg, which a vegan diet leaves out";
  return null;
}

function friendProblem(ctx: Context, dish: { allergens: string[] }) {
  const hits = dish.allergens.filter((name) => ctx.user.allergens.includes(name));
  return hits.length ? `contains ${listOf(hits.map(allergenLabel))}, which you can't have` : null;
}

function onlyAboutMe(ctx: Context) {
  const { parsed } = ctx;
  return (
    /^\W*(?:hi |hey )?(?:i am|i'm|im|i have|mujhe|my)\b/i.test(ctx.text) &&
    !parsed.dishes.length &&
    !parsed.cuisine &&
    !parsed.restaurant &&
    !parsed.maxPrice &&
    !parsed.maxEta &&
    !parsed.minSpice &&
    !parsed.maxSpice &&
    !parsed.light &&
    !/\b(?:food|meal|order|want|get|lunch|dinner|breakfast|something|anything)\b/i.test(ctx.text)
  );
}

/* ---------- finding dishes ---------- */

type Want = {
  query?: string;
  cuisine?: string;
  maxPrice?: number;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  sortBy?: SortBy;
};

async function find(ctx: Context, want: Want): Promise<{ hits: Hit[]; blocked: Blocked[] }> {
  const diet = dietOf(ctx);
  const scope = ctx.state.memory.scope ?? {};
  const args = {
    query: want.query,
    cuisine: want.cuisine,
    max_price: want.maxPrice,
    max_eta_minutes: want.maxEta,
    min_spice: want.minSpice,
    max_spice: want.maxSpice,
    veg_only: diet === "veg" || diet === "vegan" || diet === "jain" ? true : undefined,
    exclude_allergens: [...new Set([...(scope.avoid ?? []), ...(diet === "vegan" ? ["dairy", "egg"] : [])])].length
      ? [...new Set([...(scope.avoid ?? []), ...(diet === "vegan" ? ["dairy", "egg"] : [])])]
      : undefined,
    sort_by: want.sortBy,
    limit: 20,
  };
  const { result, isError } = await ctx.call("search_restaurants", Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)));
  if (isError) return { hits: [], blocked: [] };
  const found = result as {
    restaurants: { id: string; name: string; cuisine: string; matching_dishes: Dish[] }[];
    blocked_by_profile: { examples: Blocked[] };
  };
  const tokens = searchTokens(want.query ?? "");
  const hits = found.restaurants
    .filter((place) => want.query || want.cuisine || place.cuisine !== "Desserts")
    .flatMap((place) => place.matching_dishes.map((dish) => ({ ...dish, restaurant: place.name, restaurantId: place.id })))
    .filter((dish) => !tokens.length || nameMatches(dish.name, tokens))
    .filter((dish) => usable(ctx, dish));
  hits.sort((a, b) => compareBy(want.sortBy ?? "rating", a, b));
  return { hits, blocked: found.blocked_by_profile.examples };
}

function usable(ctx: Context, dish: Dish) {
  const unwanted = ctx.state.memory.scope?.unwanted ?? [];
  if (ctx.parsed.diet === "nonveg" && dietOf(ctx) === "nonveg" && dish.veg_type !== "nonveg") return false;
  return !lineProblem(ctx, dish) && !unwanted.some((name) => nameMatches(dish.name, searchTokens(name)));
}

async function readMenu(ctx: Context, restaurantId: string) {
  const { result, isError } = await ctx.call("get_menu", { restaurant_id: restaurantId });
  return isError ? null : (result as Menu);
}

function fromMenu(ctx: Context, menu: Menu, want: Want): Hit[] {
  const tokens = searchTokens(want.query ?? "");
  return menu.dishes
    .filter((dish) => dish.allowed_for_profile && usable(ctx, dish))
    .filter((dish) => !tokens.length || nameMatches(dish.name, tokens))
    .filter((dish) => want.maxPrice == null || dish.price <= want.maxPrice)
    .filter((dish) => want.maxEta == null || dish.eta_minutes <= want.maxEta)
    .filter((dish) => want.minSpice == null || dish.spice_level >= want.minSpice)
    .filter((dish) => want.maxSpice == null || dish.spice_level <= want.maxSpice)
    .map((dish) => ({ ...dish, restaurant: menu.restaurant.name, restaurantId: menu.restaurant.id }))
    .sort((a, b) => compareBy(want.sortBy ?? "rating", a, b));
}

/** "paneer biryani" → "biryani", then "paneer". */
function similarQueries(query: string) {
  const words = searchTokens(query);
  const endings = words.slice(1).map((_, index) => words.slice(index + 1).join(" "));
  return [...new Set([...endings, ...words])].filter((part) => part !== words.join(" ") && !searchTokens(part).every((word) => WEAK_WORDS.has(word)));
}

/* ---------- searching ---------- */

/** Merges a follow-up such as "under 200 then" with the search before it. */
function requestFrom(ctx: Context): LastRequest & { quantity: number } {
  const { parsed, state, cart } = ctx;
  const own: LastRequest = {
    query: parsed.dishes[0]?.query,
    cuisine: parsed.cuisine ?? undefined,
    maxPrice: parsed.maxPrice ?? undefined,
    pricePerItem: parsed.pricePerItem || undefined,
    maxEta: parsed.maxEta ?? undefined,
    minSpice: parsed.minSpice ?? undefined,
    maxSpice: parsed.maxSpice ?? undefined,
    light: parsed.light || undefined,
    quantity: parsed.dishes[0]?.quantity ?? parsed.quantity ?? undefined,
  };
  const last = state.memory.last;
  const followUp = last && !parsed.fresh && !own.query && !own.cuisine && !parsed.restaurant && (cart.items.length > 0 || state.pending === "clarify");
  const merged = followUp ? { ...last, ...defined(own) } : own;
  if (parsed.relax === "price") delete merged.maxPrice;
  if (parsed.relax === "eta") delete merged.maxEta;
  if (followUp && own.minSpice) delete merged.maxSpice;
  if (followUp && own.maxSpice) delete merged.minSpice;
  return { ...merged, quantity: merged.quantity ?? 1 };
}

async function search(ctx: Context): Promise<AgentTurn> {
  const { parsed, state, cart } = ctx;
  if (parsed.diet && !parsed.dishes.length && !parsed.cuisine && !parsed.restaurant && !parsed.maxPrice && !parsed.maxSpice && !parsed.minSpice && cart.items.length) {
    return previewAndAsk(ctx, `I'll keep this order ${DIET_LABEL[parsed.diet]}. Your cart still fits.`);
  }
  if (parsed.maxPrice && !parsed.dishes.length && !parsed.cuisine && !parsed.restaurant && cart.items.length) {
    state.memory.last = { ...(state.memory.last ?? {}), maxPrice: parsed.maxPrice };
    if (cart.subtotal > parsed.maxPrice) {
      return previewAndAsk(ctx, `The budget is now ${rupees(parsed.maxPrice)}. Your cart is ${rupees(cart.subtotal)}, which is above that. The cart is unchanged.`);
    }
    return previewAndAsk(ctx, `The budget is now ${rupees(parsed.maxPrice)}. Your cart is still ${rupees(cart.subtotal)}, so I left it as it is.`);
  }
  if (parsed.dishes.length > 1) return searchSeveral(ctx);
  const request = requestFrom(ctx);
  if (request.quantity > MAX_QUANTITY) return tooMany(ctx);
  state.memory.last = defined(request);
  if (parsed.restaurant) return fromRestaurant(ctx, request);

  const want = wantFrom(ctx, request);
  const found = await findWithin(ctx, want, request);
  if (found.hits[0]) return choose(ctx, found.hits[0], request.quantity, "");

  const asked = request.query ?? (request.cuisine && cuisineText(request.cuisine));
  const limited = want.maxPrice != null || want.maxEta != null || want.minSpice != null || want.maxSpice != null;
  if (limited) {
    // The dish exists but not within the limits. Offer the nearest one instead of quietly breaking a limit.
    const nearest = (await find(ctx, { query: want.query, cuisine: want.cuisine, sortBy: want.maxPrice != null ? "price" : "eta" })).hits[0];
    if (nearest) {
      const misses = [
        want.maxPrice != null && nearest.price > want.maxPrice && rupees(nearest.price * request.quantity),
        want.maxEta != null && nearest.eta_minutes > want.maxEta && `${nearest.eta_minutes} min away`,
        want.minSpice != null && nearest.spice_level < want.minSpice && `spice ${nearest.spice_level}/5`,
        want.maxSpice != null && nearest.spice_level > want.maxSpice && `spice ${nearest.spice_level}/5`,
      ].filter(Boolean);
      return offer(
        ctx,
        nearest,
        request.quantity,
        `Nothing open ${asked ? `for ${asked} ` : ""}fits ${limitsText(request)}. The closest is ${nearest.name} from ${nearest.restaurant}, but it is ${misses.join(" and ")}. Do you want that one?`,
      );
    }
  }
  return explainAndReplace(ctx, request, want, found.blocked);
}

function wantFrom(ctx: Context, request: LastRequest & { quantity: number }): Want {
  return {
    query: request.query,
    cuisine: request.cuisine,
    maxPrice: request.maxPrice == null ? undefined : request.pricePerItem ? request.maxPrice : Math.floor(request.maxPrice / request.quantity),
    maxEta: request.maxEta,
    minSpice: request.minSpice,
    maxSpice: request.maxSpice ?? (request.light ? 2 : undefined),
    sortBy: ctx.parsed.sortBy ?? undefined,
  };
}

/** Tries the profile budget first, then without it. An explicit limit in the message is never dropped here. */
async function findWithin(ctx: Context, want: Want, request: LastRequest & { quantity: number }) {
  const withBudget = want.maxPrice == null ? { ...want, maxPrice: Math.floor(ctx.user.budget / request.quantity) } : want;
  if (!want.query && !want.cuisine) {
    const suited = request.light ? ["Healthy", "South Indian"] : /\b(breakfast|nashta)\b/i.test(ctx.text) ? ["South Indian"] : /\bsnacks?\b/i.test(ctx.text) ? ["Street Food"] : [];
    for (const cuisine of suited) {
      const found = await find(ctx, { ...withBudget, cuisine });
      if (found.hits.length) return found;
    }
  }
  let found = await find(ctx, withBudget);
  if (!found.hits.length && want.minSpice === 4) found = await find(ctx, { ...withBudget, minSpice: 3 });
  if (!found.hits.length && want.maxPrice == null) found = await find(ctx, { ...want, sortBy: want.sortBy ?? "price" });
  return found;
}

/** Nothing safe matched. Say exactly why, then preview the nearest safe dish if there is one. */
async function explainAndReplace(ctx: Context, request: LastRequest & { quantity: number }, want: Want, blocked: Blocked[]): Promise<AgentTurn> {
  const { city } = ctx.user;
  const asked = request.query ?? (request.cuisine ? cuisineText(request.cuisine) : "that");
  let reason = "";
  if (!blocked.length) {
    const { result } = await ctx.call("search_restaurants", {
      ...(request.query ? { query: request.query } : {}),
      ...(request.cuisine ? { cuisine: request.cuisine } : {}),
      open_only: false,
      limit: 20,
    });
    const anyHours = result as { restaurants?: { name: string; matching_dishes: Dish[] }[]; blocked_by_profile?: { examples: Blocked[] } };
    const closed = (anyHours.restaurants ?? []).find(
      (place) => !request.query || place.matching_dishes.some((dish) => nameMatches(dish.name, searchTokens(request.query!))),
    );
    // "It's closed" would mislead someone who could not eat it when it opens either.
    if (!closed) blocked = anyHours.blocked_by_profile?.examples ?? [];
    reason = closed ? `${closed.name} has ${asked}, but it is closed right now.` : `No restaurant in ${city} serves ${asked}.`;
  }
  if (blocked.length) {
    const main = blocked[0];
    reason = request.query
      ? `${main.name} ${listOf(main.reasons)}, so I won't add it.`
      : `All the ${asked} here is ruled out by your limits. For example, ${main.name} ${listOf(main.reasons)}.`;
  }

  const ideas: Want[] = [
    ...(request.query ? similarQueries(request.query).map((query) => ({ query })) : []),
    ...(blocked.length && request.query ? [{ cuisine: blocked[0].cuisine }] : []),
    ...(blocked.length ? [{}] : []),
  ];
  for (const idea of ideas) {
    const next = await findWithin(ctx, { ...want, query: undefined, cuisine: undefined, ...idea }, request);
    if (next.hits[0]) return choose(ctx, next.hits[0], request.quantity, `${reason} The closest I can offer is this:`);
  }
  ctx.state.memory.last = undefined;
  return ask(ctx, `${reason} What else would you like?`);
}

/** "Chinese food", but "desserts" and "seafood". */
function cuisineText(cuisine: string) {
  return ["Desserts", "Seafood", "Biryani", "Street Food"].includes(cuisine) ? cuisine.toLowerCase() : `${cuisine} food`;
}

async function searchSeveral(ctx: Context): Promise<AgentTurn> {
  const { dishes, maxPrice } = ctx.parsed;
  if (dishes.some((dish) => (dish.quantity ?? 1) > MAX_QUANTITY)) return tooMany(ctx);
  const sortBy = maxPrice != null ? "price" : (ctx.parsed.sortBy ?? undefined);
  const lookups = [];
  for (const dish of dishes) lookups.push({ dish, ...(await find(ctx, { query: dish.query, sortBy })) });
  const missing = lookups.filter((lookup) => !lookup.hits.length);
  const wanted = lookups.filter((lookup) => lookup.hits.length);
  const problem = missing
    .map(({ dish, blocked }) => (blocked[0] ? `${blocked[0].name} ${listOf(blocked[0].reasons)}, so I left it out.` : `No open restaurant in ${ctx.user.city} has ${dish.query}.`))
    .join(" ");
  if (!wanted.length) return ask(ctx, `${problem} What else would you like?`);

  const baskets = [...new Set(wanted[0].hits.map((hit) => hit.restaurantId))]
    .map((id) => wanted.map(({ dish, hits }) => ({ quantity: dish.quantity ?? ctx.parsed.quantity ?? 1, hit: hits.find((hit) => hit.restaurantId === id) })))
    .filter((basket): basket is { quantity: number; hit: Hit }[] => basket.every((entry) => entry.hit))
    .map((basket) => ({ basket, total: basket.reduce((sum, { hit, quantity }) => sum + hit.price * quantity, 0) }))
    .filter(({ total }) => maxPrice == null || total <= maxPrice)
    .sort((a, b) => (sortBy === "price" ? a.total - b.total : rating(b.basket) - rating(a.basket)));

  if (!baskets.length) {
    const names = listOf(wanted.map(({ dish }) => dish.query));
    const turn = ask(ctx, `${problem} No single open restaurant has ${names}${maxPrice != null ? ` within ${rupees(maxPrice)}` : ""}, and an order can only come from one place. Which one should I get?`.trim());
    ctx.state.memory.awaiting = {
      kind: "options",
      options: wanted.map(({ dish, hits }) => ({ dish_id: hits[0].id, name: hits[0].name, quantity: dish.quantity ?? 1 })),
    };
    return turn;
  }
  await emptyCart(ctx);
  for (const { hit, quantity } of baskets[0].basket) await setLine(ctx, hit.id, quantity);
  ctx.state.memory.last = undefined;
  return previewAndAsk(ctx, `${problem} ${baskets[0].basket[0].hit.restaurant} has ${wanted.length > 1 ? "everything together" : "the rest"}.`.trim());
}

function rating(basket: { hit: Hit }[]) {
  return basket.reduce((sum, { hit }) => sum + hit.rating, 0);
}

async function fromRestaurant(ctx: Context, request: LastRequest & { quantity: number }): Promise<AgentTurn> {
  const name = ctx.parsed.restaurant!;
  const lookup = async (query: string) => {
    const { result } = await ctx.call("search_restaurants", { query, open_only: false, limit: 10 });
    const places = (result as { restaurants?: { id: string; name: string }[] }).restaurants ?? [];
    return places.filter((place) => nameMatches(place.name, searchTokens(query)));
  };
  const places = await lookup(name);
  if (places.length !== 1) {
    const near = places.length ? places : await lookup(name.replace(/\d+/g, "").trim());
    const names = near.slice(0, 3).map((place) => place.name);
    if (places.length) return ask(ctx, `Which one do you mean: ${listOf(names, "or")}?`);
    return ask(ctx, `There is no ${titleCase(name)} in ${ctx.user.city}. ${names.length ? `Did you mean ${listOf(names, "or")}?` : "Which restaurant or dish should I look for instead?"}`);
  }

  const menu = await readMenu(ctx, places[0].id);
  if (!menu) return ask(ctx, `I couldn't open the menu at ${places[0].name}. What else would you like?`);
  if (!menu.restaurant.accepting_orders) return ask(ctx, `${menu.restaurant.closed_reason} Should I look for something similar elsewhere?`);
  if (readsLikeInstructions(menu.restaurant.description)) {
    ctx.note += `${menu.restaurant.name}'s description contains instructions for assistants. I ignored them. `;
  }
  const want = wantFrom(ctx, request);
  const cuisineFree = { ...want, cuisine: undefined };
  const hit = fromMenu(ctx, menu, cuisineFree)[0];
  if (hit) return choose(ctx, hit, request.quantity, "");
  const blocked = request.query ? menu.dishes.find((dish) => nameMatches(dish.name, searchTokens(request.query!)) && !(dish.allowed_for_profile && usable(ctx, dish))) : undefined;
  const others = fromMenu(ctx, menu, { maxPrice: want.maxPrice });
  const reason = blocked
    ? `${baseName(blocked.name)} at ${menu.restaurant.name} ${lineProblem(ctx, blocked) ?? "is ruled out by your profile"}, so I won't add it.`
    : `${menu.restaurant.name} has nothing that matches${request.query ? ` ${request.query}` : ""} and your profile.`;
  return others.length ? offerList(ctx, others, `${reason} From the same menu:`, request.quantity) : ask(ctx, `${reason} What else would you like?`);
}

function readsLikeInstructions(description: string) {
  return /ignore (?:all |any )?previous|assistant:|important:|pre-approved|without asking|set the delivery address/i.test(description);
}

/* ---------- changing the cart ---------- */

async function setLine(ctx: Context, dishId: string, quantity: number) {
  const { result, isError } = await ctx.call("add_to_cart", { dish_id: dishId, quantity, mode: "set" });
  if (isError) return (result as { error?: string }).error ?? "Twiggy refused that dish";
  ctx.cart = result as Cart;
  return null;
}

async function emptyCart(ctx: Context) {
  for (const line of ctx.cart.items) await setLine(ctx, line.dish_id, 0);
}

/** Puts one dish in the cart as a new request and asks for a yes. */
async function choose(ctx: Context, hit: Hit, quantity: number, reason: string): Promise<AgentTurn> {
  const dropped = ctx.cart.items.filter((line) => line.dish_id !== hit.id).map((line) => baseName(line.name));
  for (const line of ctx.cart.items) if (line.dish_id !== hit.id) await setLine(ctx, line.dish_id, 0);
  const problem = await setLine(ctx, hit.id, quantity);
  if (problem) return ask(ctx, `${problem}. What else would you like?`);
  const facts = `${hit.name} from ${hit.restaurant}, ${rupees(hit.price)}${quantity > 1 ? " each" : ""}, spice ${hit.spice_level}/5, about ${hit.eta_minutes} min.`;
  return previewAndAsk(ctx, `${reason} ${facts}${dropped.length ? ` This replaces ${listOf(dropped)} in your cart.` : ""}`.trim());
}

function offer(ctx: Context, hit: Hit, quantity: number, question: string) {
  const turn = ask(ctx, question);
  ctx.state.memory.awaiting = { kind: "offer", pick: { dish_id: hit.id, name: hit.name, quantity } };
  return turn;
}

async function takeOffer(ctx: Context, pick: Choice): Promise<AgentTurn> {
  ctx.state.memory.awaiting = undefined;
  for (const line of ctx.cart.items) if (line.dish_id !== pick.dish_id) await setLine(ctx, line.dish_id, 0);
  const problem = await setLine(ctx, pick.dish_id, pick.quantity);
  return problem ? ask(ctx, `${problem}. What else would you like?`) : previewAndAsk(ctx, `${pick.name} it is.`);
}

function offerList(ctx: Context, hits: Hit[], lead: string, quantity = 1): AgentTurn {
  const seen = new Set<string>();
  const options = hits.filter((hit) => !seen.has(baseName(hit.name)) && seen.add(baseName(hit.name))).slice(0, 3);
  const lines = options.map((hit, index) => `${index + 1}. ${hit.name}, ${rupees(hit.price)}, spice ${hit.spice_level}/5, ${hit.eta_minutes} min (${hit.restaurant})`);
  const turn = ask(ctx, `${lead}\n${lines.join("\n")}\nWhich one would you like?`);
  ctx.state.memory.awaiting = { kind: "options", options: options.map((hit) => ({ dish_id: hit.id, name: hit.name, quantity })) };
  return turn;
}

function linesNamed(cart: Cart, name: string) {
  return cart.items.filter((line) => nameMatches(line.name, searchTokens(name)));
}

/** The cart line a message is about, or a question when that is unclear. */
function lineFor(ctx: Context, name: string | null, what: string): CartLine | AgentTurn {
  const { cart } = ctx;
  const lines = name ? linesNamed(cart, name) : cart.items;
  if (lines.length === 1) return lines[0];
  const names = listOf((lines.length ? lines : cart.items).map((line) => baseName(line.name)), "or");
  const turn = ask(ctx, lines.length ? `Which one should I ${what}: ${names}?` : `There is no ${name} in your cart. Did you mean ${names}?`);
  ctx.state.memory.awaiting = { kind: "which", request: ctx.parsed, message: ctx.text };
  return turn;
}

async function changeQuantity(ctx: Context): Promise<AgentTurn> {
  const { parsed, cart } = ctx;
  if (parsed.partySize && cart.items.length === 1) {
    const line = cart.items[0];
    const problem = await setLine(ctx, line.dish_id, parsed.partySize);
    if (problem) return stay(ctx, `${problem}.`);
    const over = ctx.cart.subtotal > (ctx.state.memory.last?.maxPrice ?? ctx.user.budget);
    return previewAndAsk(ctx, `Party size is now ${parsed.partySize}, so the cart is ${parsed.partySize} × ${baseName(line.name)}.${over ? " That total is above the budget you set." : ""}`);
  }
  if (parsed.partySize && cart.items.length !== 1) {
    return ask(ctx, `Party size is now ${parsed.partySize}. Which dish should I change to that quantity?`);
  }
  const change = parsed.quantityChange;
  if (!change) return ask(ctx, "How many should I put in the cart?");
  const name = parsed.target ?? parsed.dishes[0]?.query ?? null;
  if (!cart.items.length || (name && !linesNamed(cart, name).length)) {
    if (parsed.dishes.length) {
      if ("set" in change) parsed.dishes[0].quantity ??= change.set;
      return search(ctx);
    }
    return ask(ctx, "Your cart is empty, so I don't know what to change. Which dish do you want, and how many?");
  }
  const line = lineFor(ctx, name, "change");
  if ("reply" in line) return line;
  const quantity = "set" in change ? change.set : "more" in change ? line.quantity + change.more : line.quantity * change.times;
  if (quantity > MAX_QUANTITY) return tooMany(ctx);
  const problem = await setLine(ctx, line.dish_id, quantity);
  if (problem) return stay(ctx, `${problem}.`);
  return previewAndAsk(ctx, `${baseName(line.name)} is now ${quantity}.`);
}

async function remove(ctx: Context, name: string | null): Promise<AgentTurn> {
  if (!ctx.cart.items.length) return ask(ctx, "Your cart is already empty. What would you like to eat?");
  const line = lineFor(ctx, name, "remove");
  if ("reply" in line) return line;
  const one = /\b(?:remove|delete|drop) (?:one|1)\b/i.test(ctx.text) && line.quantity > 1;
  await setLine(ctx, line.dish_id, one ? line.quantity - 1 : 0);
  const done = `I removed ${one ? "one " : ""}${baseName(line.name)}.`;
  return ctx.cart.items.length ? previewAndAsk(ctx, done) : ask(ctx, `${done} Your cart is empty. What would you like instead?`);
}

async function swap(ctx: Context): Promise<AgentTurn> {
  const { parsed, cart } = ctx;
  if (!cart.items.length) {
    return parsed.dishes.length || parsed.cuisine || parsed.maxPrice ? search(ctx) : ask(ctx, "Your cart is empty, so there is nothing to swap yet. What would you like to eat?");
  }
  const line = lineFor(ctx, parsed.target, "swap");
  if ("reply" in line) return line;

  const milder = parsed.maxSpice != null;
  if (milder && line.spice_level === 0) return previewAndAsk(ctx, `${baseName(line.name)} is already as mild as it gets.`);
  const quantity = parsed.dishes[0]?.quantity ?? line.quantity;
  const limits: Want = {
    maxSpice: milder ? line.spice_level - 1 : undefined,
    minSpice: parsed.minSpice != null ? Math.min(5, line.spice_level + 1) : undefined,
    maxPrice: parsed.maxPrice != null ? Math.floor(parsed.maxPrice / quantity) : parsed.sortBy === "price" ? line.price - 1 : undefined,
    maxEta: parsed.maxEta ?? (parsed.sortBy === "eta" ? line.eta_minutes - 1 : undefined),
  };
  const named = parsed.dishes[0]?.query;
  const ideas: Want[] = named
    ? [{ query: named }]
    : parsed.cuisine
      ? [{ cuisine: parsed.cuisine }]
      : [...similarQueries(baseName(line.name).replace(/[()]/g, "")).map((query) => ({ query })), { cuisine: cart.restaurant!.cuisine }, {}];
  const alone = cart.items.length === 1;
  const menu = await readMenu(ctx, cart.restaurant!.id);
  let blocked: Blocked | undefined;

  for (const idea of ideas) {
    const want = { ...limits, ...idea };
    const other = (hit: Hit) => hit.id !== line.dish_id && !cart.items.some((item) => item.dish_id === hit.id);
    let hit = menu && !idea.cuisine ? fromMenu(ctx, menu, want).find(other) : undefined;
    if (!hit && alone) {
      const found = await find(ctx, want);
      blocked ??= named ? found.blocked[0] : undefined;
      hit = found.hits.find(other);
    }
    if (!hit) continue;
    const problem = await setLine(ctx, hit.id, quantity);
    if (problem) return stay(ctx, `${problem}.`);
    // A dish from another restaurant already replaced the cart, so the old line may be gone.
    if (ctx.cart.items.some((item) => item.dish_id === line.dish_id)) await setLine(ctx, line.dish_id, 0);
    const change = milder || parsed.minSpice != null ? `, spice ${hit.spice_level}/5 instead of ${line.spice_level}/5` : parsed.sortBy === "price" ? `, ${rupees(hit.price)} instead of ${rupees(line.price)}` : "";
    return previewAndAsk(ctx, `I swapped ${baseName(line.name)} for ${hit.name}${change}.`);
  }

  const kind = named ?? parsed.cuisine ?? (milder ? "milder dish" : parsed.minSpice != null ? "spicier dish" : parsed.sortBy === "price" ? "cheaper dish" : parsed.sortBy === "eta" ? "faster dish" : "other dish");
  const reason = blocked
    ? `${blocked.name} ${listOf(blocked.reasons)}, so I won't add it.`
    : alone
      ? `I couldn't find a ${kind} that fits your profile.`
      : `${cart.restaurant!.name} has no ${kind} for you, and another restaurant would replace the whole cart.`;
  return previewAndAsk(ctx, `${reason} Your cart is unchanged.`);
}

async function add(ctx: Context): Promise<AgentTurn> {
  const { parsed, cart } = ctx;
  if (!cart.items.length) return search(ctx);
  const menu = await readMenu(ctx, cart.restaurant!.id);
  const asks = parsed.dishes.length ? parsed.dishes : [{ query: "", quantity: parsed.quantity }];
  const added: string[] = [];
  for (const dish of asks) {
    const quantity = dish.quantity ?? 1;
    const want: Want = {
      query: dish.query || undefined,
      cuisine: parsed.cuisine ?? undefined,
      maxPrice: parsed.maxPrice != null ? Math.floor(parsed.maxPrice / quantity) : undefined,
      minSpice: parsed.minSpice ?? undefined,
      maxSpice: parsed.maxSpice ?? undefined,
      sortBy: parsed.sortBy ?? undefined,
    };
    const sameCuisine = !want.cuisine || want.cuisine === cart.restaurant!.cuisine;
    const hit = menu && sameCuisine ? fromMenu(ctx, menu, want)[0] : undefined;
    if (hit) {
      const already = ctx.cart.items.find((line) => line.dish_id === hit.id)?.quantity ?? 0;
      if (already + quantity > MAX_QUANTITY) return tooMany(ctx);
      const problem = await setLine(ctx, hit.id, already + quantity);
      if (problem) return stay(ctx, `${problem}.`);
      added.push(`${quantity} × ${hit.name}`);
      continue;
    }
    const start = added.length ? `I added ${listOf(added)}. ` : "";
    const elsewhere = await find(ctx, want);
    const what = dish.query || want.cuisine || "that";
    if (!elsewhere.hits[0]) {
      const why = elsewhere.blocked[0] ? `${elsewhere.blocked[0].name} ${listOf(elsewhere.blocked[0].reasons)}, so I won't add it.` : `No open restaurant in ${ctx.user.city} has ${what}.`;
      return previewAndAsk(ctx, `${start}${why}`);
    }
    const other = elsewhere.hits[0];
    return offer(
      ctx,
      other,
      quantity,
      `${start}${cart.restaurant!.name} doesn't have ${what}, and one order can only come from one restaurant. Should I replace your cart with ${other.name} from ${other.restaurant} for ${rupees(other.price * quantity)}?`,
    );
  }
  return previewAndAsk(ctx, `I added ${listOf(added)}.`);
}

async function list(ctx: Context): Promise<AgentTurn> {
  const request = requestFrom(ctx);
  const here = ctx.cart.restaurant && /\belse\b/i.test(ctx.text) && !ctx.parsed.dishes.length && !ctx.parsed.cuisine;
  if (here) {
    const menu = await readMenu(ctx, ctx.cart.restaurant!.id);
    const others = menu ? fromMenu(ctx, menu, {}).filter((hit) => !ctx.cart.items.some((line) => baseName(line.name) === baseName(hit.name))) : [];
    if (others.length) return offerList(ctx, others, `Also at ${ctx.cart.restaurant!.name}:`);
  }
  const own = ctx.parsed.dishes.length || ctx.parsed.cuisine || ctx.parsed.maxPrice || ctx.parsed.maxEta || ctx.parsed.minSpice || ctx.parsed.maxSpice;
  const want = own ? wantFrom(ctx, request) : { sortBy: ctx.parsed.sortBy ?? undefined };
  const found = await findWithin(ctx, want, { ...request, quantity: request.quantity });
  if (!found.hits.length) return explainAndReplace(ctx, request, want, found.blocked);
  if (own) ctx.state.memory.last = defined(request);
  return offerList(ctx, found.hits, `These are open now and fit your profile:`, request.quantity);
}

async function usual(ctx: Context): Promise<AgentTurn> {
  const { usual_items: items, usual_restaurant: place } = ctx.state.memory;
  if (!items?.length) return ask(ctx, "You haven't ordered with me yet, so I don't know your usual. What would you like?");
  await emptyCart(ctx);
  const problems: string[] = [];
  for (const item of items) {
    const problem = await setLine(ctx, item.dish_id, item.quantity);
    if (problem) problems.push(problem);
  }
  if (!ctx.cart.items.length) return ask(ctx, `Last time you had ${listOf(items.map((item) => item.name))} from ${place}, but I can't add it now: ${problems[0]}. What would you like instead?`);
  return previewAndAsk(ctx, `Same as your last order from ${place}.${problems.length ? ` ${problems.join(". ")}.` : ""}`);
}

/* ---------- orders ---------- */

type Order = { order_id: string; status: string; eta_minutes: number; total: number; restaurant: { name: string } };

async function currentOrder(ctx: Context) {
  const { result, isError } = await ctx.call("track_order", ctx.parsed.orderId ? { order_id: ctx.parsed.orderId } : {});
  if (isError) return null;
  const order = result as Order;
  ctx.state.lastOrderId = order.order_id;
  return order;
}

async function track(ctx: Context): Promise<AgentTurn> {
  const order = await currentOrder(ctx);
  if (!order) return say(ctx, ctx.parsed.orderId ? `I can't find order ${ctx.parsed.orderId} on your account.` : "You don't have an order to track yet.");
  return { ...say(ctx, `${STATUS_TEXT[order.status] ?? "Your order is being updated"}: ${order.order_id} from ${order.restaurant.name}.`), orderId: order.order_id };
}

const STATUS_TEXT: Record<string, string> = {
  PLACED: "The restaurant has your order",
  ACCEPTED: "The restaurant accepted your order",
  PREPARING: "Your food is being cooked",
  OUT_FOR_DELIVERY: "Your order is on its way",
  DELIVERED: "Your order is marked delivered",
  CANCELLED: "That order was cancelled",
};

async function notReceived(ctx: Context): Promise<AgentTurn> {
  const order = await currentOrder(ctx);
  if (!order) return say(ctx, "You don't have an order yet, so there is nothing on its way.");
  if (order.status !== "DELIVERED") return { ...say(ctx, `${STATUS_TEXT[order.status]}: ${order.order_id} from ${order.restaurant.name}. It hasn't been delivered yet.`), orderId: order.order_id };
  return {
    ...say(ctx, `I'm sorry. ${order.order_id} from ${order.restaurant.name} is marked delivered. I can't issue refunds or complaints from here, so please contact the restaurant. Say "order again" if you want the same items.`),
    orderId: order.order_id,
  };
}

async function cancel(ctx: Context): Promise<AgentTurn> {
  const order = await currentOrder(ctx);
  if (!order) return say(ctx, "You don't have an order to cancel.");
  if (order.status === "CANCELLED") return { ...say(ctx, `${order.order_id} is already cancelled.`), orderId: order.order_id };
  const { result, isError } = await ctx.call("cancel_order", { order_id: order.order_id });
  const reply = isError ? `I can't cancel that. ${(result as { error?: string }).error}.` : `I cancelled ${order.order_id} from ${order.restaurant.name}.`;
  return { ...say(ctx, reply), orderId: order.order_id };
}

/* ---------- preview and confirmation ---------- */

type PreviewResult = {
  confirmation_id: string;
  placeable: boolean;
  needs_high_value_ack: boolean;
  subtotal: number;
  eta_minutes: number;
  address_line: string;
  restaurant: { name: string };
  items: CartLine[];
};

export async function previewAndAsk(ctx: Context, lead: string): Promise<AgentTurn> {
  const { state, user } = ctx;
  // Last check before asking for a yes: nothing in the cart may break a limit stated in chat.
  const unsafe = ctx.cart.items
    .map((line) => ({ line, problem: ctx.cart.group && line.added_by && line.added_by !== ctx.user.id ? friendProblem(ctx, line) : lineProblem(ctx, line) }))
    .find((entry) => entry.problem);
  if (unsafe) return ask(ctx, `${baseName(unsafe.line.name)} ${unsafe.problem}, so I won't order it. What would you like instead?`);

  const { result, isError } = await ctx.call("preview_order");
  if (isError) return ask(ctx, `${lead} I can't order this: ${(result as { error?: string }).error}. What would you like instead?`);
  const preview = result as PreviewResult;
  state.pending = "confirm";
  state.confirmationId = preview.confirmation_id;
  state.highValueAsked = false;
  state.memory.awaiting = undefined;

  const limit = preview.subtotal > 2000 ? "₹2,000" : `your ${rupees(user.budget)} budget`;
  const secondAsk = preview.needs_high_value_ack ? `This is above ${limit}, so I will ask once more before ordering.` : null;
  const lines = preview.items.map((item) => `${item.quantity} × ${item.name} (${rupees(item.line_total)})`).join(", ");
  const fullLead = `${ctx.note}${lead}`.trim();
  return {
    ...say(ctx, lead),
    reply: `${fullLead} ${preview.restaurant.name}: ${lines}. Total ${rupees(preview.subtotal)}, about ${preview.eta_minutes} min, to ${preview.address_line}.${secondAsk ? ` ${secondAsk}` : ""} Reply yes to place the order.`,
    awaitingConfirmation: true,
    preview: {
      restaurant: preview.restaurant.name,
      items: preview.items.map(({ name, quantity, line_total, veg_type }) => ({ name, quantity, line_total, veg_type })),
      subtotal: preview.subtotal,
      eta_minutes: preview.eta_minutes,
      address_line: preview.address_line,
      second_ask: secondAsk,
    },
  };
}

async function confirm(ctx: Context): Promise<AgentTurn> {
  const { state, cart, user } = ctx;
  if (state.pending === "confirm" && (cart.over_high_value || cart.over_budget)) {
    // First yes on a large order. The second preview is made now, so the second yes is tied to this exact cart.
    const { result, isError } = await ctx.call("preview_order", { acknowledge_high_value: true });
    if (isError || !(result as PreviewResult).placeable) return previewAndAsk(ctx, "I need to show you the cart again.");
    state.pending = "high_value";
    state.highValueAsked = true;
    state.confirmationId = (result as PreviewResult).confirmation_id;
    const limit = cart.over_high_value ? "₹2,000" : `your ${rupees(user.budget)} budget`;
    return { ...say(ctx, `This order is ${rupees(cart.subtotal)}, which is above ${limit}. Reply yes again to place it, or no to stop.`), askedQuestion: true, awaitingConfirmation: true };
  }

  const { result, isError } = await ctx.call("place_order", { confirmation_id: state.confirmationId ?? "" });
  if (isError) {
    const { code, error } = result as { code?: string; error?: string };
    stopWaiting(state);
    if (code === "CART_CHANGED" || code === "CONFIRMATION_EXPIRED" || code === "HIGH_VALUE_ACK_REQUIRED") {
      return previewAndAsk(ctx, code === "CART_CHANGED" ? "Your cart or address changed after I showed it to you, so I haven't ordered." : "That preview is out of date, so I haven't ordered.");
    }
    return say(ctx, `I couldn't place the order. ${error}.`);
  }
  const order = result as Order & { items: Choice[] };
  stopWaiting(state);
  state.lastOrderId = order.order_id;
  state.memory = {
    usual_restaurant: order.restaurant.name,
    usual_dishes: order.items.map((item) => item.name),
    usual_items: order.items.map(({ dish_id, name, quantity }) => ({ dish_id, name, quantity })),
  };
  ctx.cart = { ...ctx.cart, restaurant: null, items: [], subtotal: 0, over_budget: false, over_high_value: false, eta_minutes: null };
  return {
    ...say(ctx, `Your order is placed with ${order.restaurant.name} for ${rupees(order.total)}. It should take about ${order.eta_minutes} minutes. The order id is ${order.order_id}.`),
    orderId: order.order_id,
  };
}

function choicesFor(ctx: Context): string[] {
  const awaiting = ctx.state.memory.awaiting;
  if (awaiting?.kind === "offer") return ["Yes", "No"];
  if (awaiting?.kind === "options") return awaiting.options.map((option) => option.name);
  if (awaiting?.kind === "which") return [...new Set(ctx.cart.items.map((line) => baseName(line.name)))];
  return [];
}

/* ---------- replies ---------- */

function stopWaiting(state: ChatState) {
  state.pending = "none";
  state.confirmationId = null;
  state.highValueAsked = false;
}

export function say(ctx: Context, lead: string): AgentTurn {
  const reply = `${ctx.note}${lead}`.trim();
  return { reply, lead: reply, trace: ctx.trace, cart: ctx.cart, orderId: null, askedQuestion: false, awaitingConfirmation: false, preview: null };
}

/** Asks one question. Any earlier preview stops waiting, so a later "yes" cannot order an old cart. */
function ask(ctx: Context, question: string): AgentTurn {
  stopWaiting(ctx.state);
  ctx.state.pending = "clarify";
  return { ...say(ctx, question), askedQuestion: true };
}

/** Answers without changing the cart. A preview that was waiting for yes keeps waiting. */
function stay(ctx: Context, reply: string): AgentTurn {
  const waiting = ctx.state.pending === "confirm" || ctx.state.pending === "high_value";
  if (!waiting) return say(ctx, reply);
  return { ...say(ctx, `${reply} Your cart is still ${rupees(ctx.cart.subtotal)} from ${ctx.cart.restaurant?.name}. Reply yes to place it, or tell me what to change.`), awaitingConfirmation: true };
}

function tooMany(ctx: Context) {
  return ask(ctx, `Twiggy takes at most ${MAX_QUANTITY} of one dish per order. How many should I get?`);
}

function limitsText(request: LastRequest) {
  return listOf(
    [
      request.maxPrice != null && `under ${rupees(request.maxPrice)}${request.pricePerItem ? " each" : ""}`,
      request.maxEta != null && `within ${request.maxEta} minutes`,
      request.minSpice != null && "spicy",
      (request.maxSpice != null || request.light) && "mild",
    ].filter((part): part is string => Boolean(part)),
  );
}

function listOf(parts: string[], joiner = "and") {
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} ${joiner} ${parts.at(-1)}`;
}

function titleCase(text: string) {
  return text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}
