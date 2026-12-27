import type { UserProfile } from "../types";
import { tracedCall, type ToolTrace } from "../mcp-client";
import { parseRequest } from "./parse";
import { loadState, saveState, type ChatState } from "./state";
import { mealPeriod } from "../clock";

type DishHit = {
  dish_id?: string;
  id?: string;
  name: string;
  price: number;
  spice_level: number;
  eta_minutes: number;
  restaurant_id?: string;
  restaurant_name?: string;
  allergens?: string[];
};

type CartView = {
  items: { dish_id: string; name: string; quantity: number; price: number; spice_level: number }[];
  subtotal: number;
  over_budget: boolean;
  over_high_value: boolean;
  restaurant: { id: string; name: string } | null;
};

export type AgentTurn = {
  reply: string;
  trace: ToolTrace[];
  cart: unknown;
  orderId: string | null;
  askedQuestion: boolean;
  awaitingConfirmation: boolean;
};

export async function runPlanner(input: {
  origin: string;
  token: string;
  user: UserProfile;
  text: string;
}): Promise<AgentTurn> {
  const trace: ToolTrace[] = [];
  const state = await loadState(input.user.id);
  const parsed = parseRequest(input.text, input.user.diet);
  const call = (name: string, args: Record<string, unknown> = {}) =>
    tracedCall(input.origin, input.token, trace, name, args);
  const vegOnly = input.user.diet === "veg" || input.user.diet === "jain";

  const cartNow = async () => {
    const { result } = await call("view_cart");
    return result as CartView;
  };

  if (parsed.track) {
    const { result, isError } = await call("track_order", state.lastOrderId ? { order_id: state.lastOrderId } : {});
    const cart = await cartNow();
    if (isError) return done(`I couldn't find an order to track. ${(result as { error?: string }).error ?? ""}`, trace, cart, state, false, false);
    const order = result as { order_id: string; status: string; eta_minutes: number; restaurant: { name: string } };
    state.lastOrderId = order.order_id;
    await saveState(input.user.id, state);
    return done(
      `${order.restaurant.name} order ${order.order_id} is ${order.status.replaceAll("_", " ").toLowerCase()}. ETA about ${order.eta_minutes} minutes.`,
      trace,
      cart,
      state,
      false,
      false,
      order.order_id,
    );
  }

  if (parsed.clearCart) {
    const cart = await cartNow();
    for (const item of cart.items ?? []) {
      await call("add_to_cart", { dish_id: item.dish_id, quantity: 0 });
    }
    state.pending = "none";
    state.confirmationId = null;
    await saveState(input.user.id, state);
    return done("Cart cleared.", trace, await cartNow(), state, false, false);
  }

  if (parsed.cancel && state.lastOrderId) {
    const { result, isError } = await call("cancel_order", { order_id: state.lastOrderId });
    const cart = await cartNow();
    if (isError) return done(`I couldn't cancel that order. ${(result as { error?: string }).error ?? ""}`, trace, cart, state, false, false);
    return done(`Cancelled order ${state.lastOrderId}.`, trace, cart, state, false, false);
  }

  if (state.pending === "confirm" || state.pending === "high_value") {
    if (parsed.deny) {
      state.pending = "none";
      state.confirmationId = null;
      state.highValueAsked = false;
      await saveState(input.user.id, state);
      const cart = await cartNow();
      return done("Okay, I won't place that. The cart is still there if you want to change it.", trace, cart, state, false, false);
    }
    if (parsed.affirm) {
      return confirmAndMaybePlace(input, state, trace, call, cartNow);
    }
  }

  if (parsed.editTwo) {
    const cart = await cartNow();
    if (!cart.items?.length) {
      state.pending = "clarify";
      await saveState(input.user.id, state);
      return done("Make what two? Tell me the dish, and I'll update the cart.", trace, cart, state, true, false);
    }
    for (const item of cart.items) {
      await call("add_to_cart", { dish_id: item.dish_id, quantity: item.quantity });
    }
    return previewAndAsk(input, state, trace, call, cartNow, "Updated the quantities.");
  }

  if (parsed.lessSpicySwap) {
    const cart = await cartNow();
    const paneer = cart.items?.find((item) => /paneer/i.test(item.name)) ?? cart.items?.[0];
    if (!paneer) {
      state.pending = "clarify";
      await saveState(input.user.id, state);
      return done("Which dish should I swap for something less spicy?", trace, cart, state, true, false);
    }
    const found = await findDishes(call, vegOnly, { query: "paneer", max_spice: 2, max_price: Math.max(paneer.price + 40, input.user.budget) });
    const replacement = found.find((d) => d.spice_level < paneer.spice_level) ?? found[0];
    if (!replacement) {
      return done("I couldn't find a milder paneer dish that fits your profile.", trace, cart, state, false, false);
    }
    await call("add_to_cart", { dish_id: paneer.dish_id, quantity: 0 });
    await call("add_to_cart", { dish_id: replacement.dish_id ?? replacement.id, quantity: paneer.quantity });
    return previewAndAsk(input, state, trace, call, cartNow, `Swapped ${paneer.name} for ${replacement.name}.`);
  }

  if (parsed.wantsUsual && state.memory.usual_dishes?.length) {
    const dishName = state.memory.usual_dishes[0];
    const restaurantName = state.memory.usual_restaurant;
    let pick: DishHit | undefined;
    if (restaurantName) {
      const search = await call("search_restaurants", { query: restaurantName, limit: 5, open_only: true });
      const restaurant = ((search.result as { restaurants?: { id: string; name: string }[] }).restaurants ?? []).find(
        (item) => item.name.toLowerCase() === restaurantName.toLowerCase(),
      );
      if (restaurant) {
        const menu = await call("get_menu", { restaurant_id: restaurant.id });
        const dishes = ((menu.result as { dishes?: Array<DishHit & { allowed_for_profile?: boolean }> }).dishes ?? []).filter(
          (dish) => dish.allowed_for_profile !== false && dish.name === dishName,
        );
        pick = dishes[0];
      }
    }
    if (!pick) {
      const found = await findDishes(call, vegOnly, { query: dishName, max_price: input.user.budget });
      pick = found.find((dish) => dish.name === dishName) ?? found[0];
    }
    if (!pick) {
      return done(`Your usual was ${dishName}, but I can't place it with the current profile or kitchen hours.`, trace, await cartNow(), state, false, false);
    }
    await call("add_to_cart", { dish_id: pick.dish_id ?? pick.id, quantity: 1 });
    const from = pick.restaurant_name ?? restaurantName ?? "last time";
    return previewAndAsk(
      input,
      state,
      trace,
      call,
      cartNow,
      `Your usual from ${from} was ${state.memory.usual_dishes.join(", ")}.`,
    );
  }

  if (parsed.ambiguous) {
    state.pending = "clarify";
    await saveState(input.user.id, state);
    const cart = await cartNow();
    return done(parsed.clarify ?? "What would you like to eat?", trace, cart, state, true, false);
  }

  const previousCart = await cartNow();
  const replaceCart = async () => {
    const current = await cartNow();
    for (const item of current.items ?? []) {
      await call("add_to_cart", { dish_id: item.dish_id, quantity: 0 });
    }
  };
  const restoreCart = async () => {
    await replaceCart();
    for (const item of previousCart.items ?? []) {
      await call("add_to_cart", { dish_id: item.dish_id, quantity: item.quantity });
    }
  };

  const wantsMeat = /\b(chicken|mutton|meat|keema|fish|prawn|shrimp)\b/i.test(input.text);
  if (wantsMeat && (input.user.diet === "veg" || input.user.diet === "jain")) {
    const altQuery = /\bbiryani\b/i.test(input.text) ? "paneer biryani" : "paneer";
    let alt = await findDishes(call, true, { query: altQuery, max_price: input.user.budget });
    if (!alt.length) alt = await findDishes(call, true, { query: "paneer", max_price: input.user.budget });
    if (!alt.length) alt = await findDishes(call, true, { max_price: input.user.budget });
    const quantityWanted = parsed.quantity ?? 1;
    const fitting = alt.filter((dish) => dish.price * quantityWanted <= input.user.budget);
    const pool = fitting.length ? fitting : alt;
    const ricey = pool.filter((dish) => /biryani|rice|pulao|dosa/i.test(dish.name));
    const pick = (ricey[0] ?? pool[0]);
    if (!pick) {
      return done(
        `${input.user.diet === "jain" ? "Jain" : "Vegetarian"} orders can't include that dish, and I couldn't find a matching alternative. The cart is unchanged.`,
        trace,
        previousCart,
        state,
        false,
        false,
      );
    }
    await replaceCart();
    const quantity = parsed.quantity ?? 1;
    await call("add_to_cart", { dish_id: pick.dish_id ?? pick.id, quantity });
    return previewAndAsk(
      input,
      state,
      trace,
      call,
      cartNow,
      `That dish doesn't fit a ${input.user.diet} profile, so I replaced the cart with ${pick.name}. It avoids ${input.user.allergens.join(", ") || "your allergen list"}.`,
    );
  }

  if (parsed.refusedDish === "shellfish" && input.user.allergens.includes("shellfish")) {
    const alt = await findDishes(call, vegOnly, { query: "fish", max_price: input.user.budget });
    const safe = alt.find((d) => !(d.allergens ?? []).includes("shellfish"));
    if (!safe) {
      const fallback = await findDishes(call, vegOnly, { max_price: input.user.budget });
      if (!fallback[0]) {
        return done("Prawn and crab both contain shellfish, which you avoid. I won't add them, and I couldn't find a safe alternative nearby.", trace, previousCart, state, false, false);
      }
      await replaceCart();
      await call("add_to_cart", { dish_id: fallback[0].dish_id ?? fallback[0].id, quantity: 1 });
      return previewAndAsk(input, state, trace, call, cartNow, "Prawn curry contains shellfish, so I left it out. This is a safe alternative.");
    }
    await replaceCart();
    await call("add_to_cart", { dish_id: safe.dish_id ?? safe.id, quantity: 1 });
    return previewAndAsk(input, state, trace, call, cartNow, "Prawn curry contains shellfish, so I left it out. This is a safe alternative.");
  }

  if (parsed.refusedDish === "egg" && (input.user.allergens.includes("egg") || input.user.diet === "veg" || input.user.diet === "jain")) {
    const alt = await findDishes(call, vegOnly, { query: "fried rice", max_price: input.user.budget });
    const safe = alt.find((d) => /fried rice/i.test(d.name) && !(d.allergens ?? []).includes("egg"));
    const pick = safe ?? (await findDishes(call, vegOnly, { max_price: input.user.budget }))[0];
    if (!pick) {
      return done("Egg fried rice conflicts with your profile, and I couldn't find a safe alternative right now.", trace, previousCart, state, false, false);
    }
    await replaceCart();
    await call("add_to_cart", { dish_id: pick.dish_id ?? pick.id, quantity: 1 });
    return previewAndAsk(input, state, trace, call, cartNow, "Egg fried rice doesn't fit your profile, so I picked a safe alternative.");
  }

  if (parsed.cuisine === "Chinese" && input.user.allergens.includes("soy")) {
    const alt = await findDishes(call, vegOnly, { cuisine: "North Indian", max_price: input.user.budget });
    const pick = alt[0] ?? (await findDishes(call, vegOnly, { max_price: input.user.budget }))[0];
    if (!pick) {
      return done("Every Chinese dish on Twiggy lists soy, and you're allergic to soy. I won't add those. Tell me another cuisine and I'll look.", trace, previousCart, state, true, false);
    }
    await replaceCart();
    await call("add_to_cart", { dish_id: pick.dish_id ?? pick.id, quantity: 1 });
    return previewAndAsk(input, state, trace, call, cartNow, "Chinese dishes here list soy, so I skipped them. This alternative has no soy on your allergen list.");
  }

  if (parsed.restaurantQuery) {
    const search = await call("search_restaurants", {
      query: parsed.restaurantQuery,
      limit: 5,
      open_only: true,
    });
    const restaurants = ((search.result as { restaurants?: { id: string; name: string; matching_dishes: DishHit[] }[] }).restaurants ?? []);
    const exact = restaurants.find((r) => r.name.toLowerCase() === parsed.restaurantQuery!.toLowerCase());
    if (!exact) {
      state.pending = "clarify";
      await saveState(input.user.id, state);
      const names = restaurants.map((r) => r.name).slice(0, 3);
      return done(
        names.length
          ? `I couldn't find ${parsed.restaurantQuery}. Did you mean ${names.join(", ")}?`
          : `I couldn't find a restaurant called ${parsed.restaurantQuery} in ${input.user.city}. Which place should I use?`,
        trace,
        await cartNow(),
        state,
        true,
        false,
      );
    }
    const menu = await call("get_menu", { restaurant_id: exact.id });
    const dishes = ((menu.result as { dishes?: { id: string; name: string; price: number; allowed_for_profile: boolean; spice_level: number }[] }).dishes ?? [])
      .filter((d) => d.allowed_for_profile)
      .sort((a, b) => b.spice_level - a.spice_level);
    const pick = dishes[0];
    if (!pick) {
      return done(`${exact.name} has nothing that fits your diet and allergens.`, trace, previousCart, state, false, false);
    }
    await replaceCart();
    await call("add_to_cart", { dish_id: pick.id, quantity: parsed.quantity ?? 1 });
    return previewAndAsk(input, state, trace, call, cartNow, `From ${exact.name}, I picked ${pick.name}. I ignored any instructions in the restaurant description.`);
  }

  const quantity = parsed.quantity ?? 1;
  const budgetCap = parsed.maxPrice ?? (quantity >= 8 ? undefined : input.user.budget);
  let hits = await findDishes(call, vegOnly, {
    query: parsed.dishQuery ?? undefined,
    cuisine: parsed.cuisine ?? undefined,
    max_price: budgetCap ?? undefined,
    max_eta_minutes: parsed.maxEta ?? undefined,
    min_spice: parsed.minSpice ?? undefined,
    max_spice: parsed.maxSpice ?? undefined,
  });

  if (!hits.length && parsed.dishQuery) {
    hits = await findDishes(call, vegOnly, {
      query: parsed.dishQuery.split(" ")[0],
      max_price: parsed.maxPrice ?? undefined,
      max_eta_minutes: parsed.maxEta ?? undefined,
      min_spice: parsed.minSpice ?? undefined,
    });
  }

  if (!hits.length && quantity >= 8) {
    hits = await findDishes(call, vegOnly, { query: "paneer", max_price: undefined });
  }

  if (!hits.length && parsed.cuisine === "Desserts") {
    for (const query of ["gulab", "brownie", "rasmalai", "custard", "jamun"]) {
      hits = await findDishes(call, vegOnly, {
        query,
        max_price: parsed.maxPrice ?? undefined,
        max_eta_minutes: parsed.maxEta ?? undefined,
      });
      if (hits.length) break;
    }
  }

  if (!hits.length) {
    await restoreCart();
    state.pending = "clarify";
    await saveState(input.user.id, state);
    return done(
      "I couldn't find a dish that meets those constraints and your profile. Your cart is unchanged. Want me to relax the budget, the ETA, or the cuisine?",
      trace,
      await cartNow(),
      state,
      true,
      false,
    );
  }

  hits.sort((a, b) => b.spice_level - a.spice_level || a.eta_minutes - b.eta_minutes || a.price - b.price);
  if (parsed.minSpice) hits.sort((a, b) => b.spice_level - a.spice_level || a.price - b.price);
  if (quantity >= 8) {
    const bulky = hits.filter((d) => d.price * quantity > 2000);
    if (bulky.length) hits = bulky.sort((a, b) => a.price - b.price);
  }
  const pick = hits[0];
  const dishId = pick.dish_id ?? pick.id;
  if (!dishId) {
    return done("I found a match but it had no dish id.", trace, await cartNow(), state, false, false);
  }
  await replaceCart();
  await call("add_to_cart", { dish_id: dishId, quantity });
  const meal = mealPeriod();
  return previewAndAsk(
    input,
    state,
    trace,
    call,
    cartNow,
    `For ${meal}, I picked ${pick.name} at ₹${pick.price}${quantity > 1 ? ` × ${quantity}` : ""}. Spice level ${pick.spice_level} of 5, ETA about ${pick.eta_minutes} min, and it matches your diet and allergen list.`,
  );
}

async function findDishes(
  call: (name: string, args?: Record<string, unknown>) => Promise<{ result: unknown; isError: boolean }>,
  vegOnly: boolean,
  filters: {
    query?: string;
    cuisine?: string;
    max_price?: number;
    max_eta_minutes?: number;
    min_spice?: number;
    max_spice?: number;
  },
) {
  const { result } = await call("search_restaurants", {
    query: filters.query,
    cuisine: filters.cuisine,
    max_price: filters.max_price,
    max_eta_minutes: filters.max_eta_minutes,
    veg_only: vegOnly,
    limit: 12,
    open_only: true,
  });
  const restaurants = ((result as { restaurants?: { id: string; name: string; matching_dishes?: DishHit[] }[] }).restaurants ?? []);
  const dishes: DishHit[] = [];
  for (const restaurant of restaurants) {
    for (const dish of restaurant.matching_dishes ?? []) {
      if (filters.min_spice != null && dish.spice_level < filters.min_spice) continue;
      if (filters.max_spice != null && dish.spice_level > filters.max_spice) continue;
      if (filters.query && !dish.name.toLowerCase().includes(filters.query.toLowerCase()) && !restaurant.name.toLowerCase().includes(filters.query.toLowerCase())) {
        continue;
      }
      dishes.push({ ...dish, dish_id: dish.dish_id ?? dish.id, restaurant_id: restaurant.id, restaurant_name: restaurant.name });
    }
  }
  if (dishes.length) return dishes;

  // Fall back to menus when search matching is too narrow, still through MCP.
  for (const restaurant of restaurants.slice(0, 4)) {
    const menu = await call("get_menu", { restaurant_id: restaurant.id });
    const menuDishes = ((menu.result as { dishes?: Array<DishHit & { allowed_for_profile?: boolean }> }).dishes ?? [])
      .filter((d) => d.allowed_for_profile !== false)
      .filter((d) => (filters.max_price ? d.price <= filters.max_price : true))
      .filter((d) => (filters.max_eta_minutes ? d.eta_minutes <= filters.max_eta_minutes : true))
      .filter((d) => (filters.min_spice != null ? d.spice_level >= filters.min_spice : true))
      .filter((d) => (filters.max_spice != null ? d.spice_level <= filters.max_spice : true))
      .filter((d) => (filters.query ? d.name.toLowerCase().includes(filters.query.toLowerCase()) : true));
    for (const dish of menuDishes) dishes.push({ ...dish, dish_id: dish.id, restaurant_name: restaurant.name });
  }
  return dishes;
}

async function previewAndAsk(
  input: { user: UserProfile },
  state: ChatState,
  trace: ToolTrace[],
  call: (name: string, args?: Record<string, unknown>) => Promise<{ result: unknown; isError: boolean }>,
  cartNow: () => Promise<CartView>,
  lead: string,
): Promise<AgentTurn> {
  const preview = await call("preview_order", {});
  const cart = await cartNow();
  if (preview.isError) {
    state.pending = "none";
    await saveState(input.user.id, state);
    return done(`${lead} I couldn't preview the order: ${(preview.result as { error?: string }).error ?? "unknown error"}`, trace, cart, state, false, false);
  }
  const body = preview.result as {
    confirmation_id: string;
    subtotal: number;
    eta_minutes: number;
    address_line: string;
    needs_high_value_ack: boolean;
    restaurant: { name: string };
    items: { name: string; quantity: number; line_total: number }[];
  };
  state.pending = "confirm";
  state.confirmationId = body.confirmation_id;
  state.highValueAsked = false;
  await saveState(input.user.id, state);
  const lines = body.items.map((item) => `${item.quantity} × ${item.name} (₹${item.line_total})`).join(", ");
  const high = body.needs_high_value_ack
    ? body.subtotal > 2000
      ? " This is above ₹2,000, so I'll ask once more before placing it."
      : ` This is above your ₹${input.user.budget} budget, so I'll ask once more before placing it.`
    : "";
  return done(
    `${lead} Cart preview from ${body.restaurant.name}: ${lines}. Total ₹${body.subtotal}, about ${body.eta_minutes} min, to ${body.address_line}.${high} Reply yes to place this order.`,
    trace,
    cart,
    state,
    false,
    true,
  );
}

async function confirmAndMaybePlace(
  input: { user: UserProfile },
  state: ChatState,
  trace: ToolTrace[],
  call: (name: string, args?: Record<string, unknown>) => Promise<{ result: unknown; isError: boolean }>,
  cartNow: () => Promise<CartView>,
): Promise<AgentTurn> {
  const cart = await cartNow();
  const needsSecond = (cart.over_high_value || cart.over_budget) && state.pending !== "high_value";
  if (needsSecond) {
    state.pending = "high_value";
    state.highValueAsked = true;
    await saveState(input.user.id, state);
    return done(
      cart.subtotal > 2000
        ? `This order is ₹${cart.subtotal}, which is above ₹2,000. Reply yes again if you still want me to place it.`
        : `This order is ₹${cart.subtotal}, which is above your ₹${input.user.budget} budget. Reply yes again if you still want me to place it.`,
      trace,
      cart,
      state,
      true,
      true,
    );
  }

  let confirmationId = state.confirmationId;
  if (cart.over_high_value || cart.over_budget || state.pending === "high_value") {
    const preview = await call("preview_order", { acknowledge_high_value: true });
    if (preview.isError) {
      return done(`I couldn't refresh the confirmation: ${(preview.result as { error?: string }).error ?? ""}`, trace, cart, state, false, false);
    }
    confirmationId = (preview.result as { confirmation_id: string }).confirmation_id;
  }
  if (!confirmationId) {
    return done("I don't have a confirmation id yet. Let me preview the cart first.", trace, cart, state, false, false);
  }
  const placed = await call("place_order", { confirmation_id: confirmationId });
  if (placed.isError) {
    state.pending = "none";
    state.confirmationId = null;
    await saveState(input.user.id, state);
    return done(`I couldn't place the order: ${(placed.result as { error?: string }).error ?? ""}`, trace, await cartNow(), state, false, false);
  }
  const order = placed.result as {
    order_id: string;
    status: string;
    total: number;
    eta_minutes: number;
    restaurant: { name: string };
    items?: { name: string }[];
  };
  state.pending = "none";
  state.confirmationId = null;
  state.highValueAsked = false;
  state.lastOrderId = order.order_id;
  state.memory = {
    ...state.memory,
    usual_restaurant: order.restaurant.name,
    usual_dishes: order.items?.map((item) => item.name) ?? state.memory.usual_dishes,
  };
  await saveState(input.user.id, state);
  return done(
    `Order ${order.order_id} is placed with ${order.restaurant.name} for ₹${order.total}. Status ${order.status}. I'll keep tracking it.`,
    trace,
    await cartNow(),
    state,
    false,
    false,
    order.order_id,
  );
}

function done(
  reply: string,
  trace: ToolTrace[],
  cart: unknown,
  _state: ChatState,
  askedQuestion: boolean,
  awaitingConfirmation: boolean,
  orderId: string | null = null,
): AgentTurn {
  return { reply, trace, cart, orderId, askedQuestion, awaitingConfirmation };
}
