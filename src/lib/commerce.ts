import { rupees } from "./money";
import { createHash, randomBytes } from "node:crypto";
import { sql, transaction } from "./db";
import { now, withinOpenHours } from "./clock";
import { canonicalCity, deliveryEta, haversineKm } from "./geo";
import {
  DIET_LABEL,
  allergenLabel,
  normalizeAllergens,
  type Diet,
  type DishRow,
  type RestaurantRow,
  type UserProfile,
} from "./types";
import { getUserById } from "./auth";
import { baseName, compareBy, nameMatches, searchTokens, type SortBy } from "./match";

export class CommerceError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function allergenList(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function asList(value: unknown): string[] {
  return allergenList(value) ?? [];
}

function dishFrom(row: DishRow & { allergens: unknown }): DishRow {
  const allergens = allergenList(row.allergens);
  return { ...row, allergens: allergens ?? [], allergens_known: allergens !== null, jain_friendly: Boolean(row.jain_friendly) };
}

function restaurantFrom(row: RestaurantRow): RestaurantRow {
  return { ...row, is_open: Boolean(row.is_open), rating: Number(row.rating) };
}

export function dietAllows(diet: Diet, dish: DishRow) {
  if (diet === "veg") return dish.veg_type === "veg";
  if (diet === "vegan") return dish.veg_type === "veg" && !dish.allergens.includes("dairy") && !dish.allergens.includes("egg");
  if (diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly;
  if (diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true;
}

export function allergenHits(dish: DishRow, allergens: string[]) {
  const blocked = new Set(allergens);
  return dish.allergens.filter((a) => blocked.has(a));
}

/** The catalogue lists dairy, egg, gluten, peanut, shellfish, soy, and tree nut. It does not list every ingredient or shared-kitchen contact. */
export const ALLERGEN_LIMIT =
  "Twiggy lists only dairy, egg, gluten, peanut, shellfish, soy, and tree nut. It does not record other ingredients or shared-kitchen contact, so I can't promise a dish is free of cross-contact.";

export function restaurantAccepting(restaurant: RestaurantRow) {
  if (!restaurant.is_open) {
    return { ok: false as const, reason: `${restaurant.name} is closed and cannot take orders.` };
  }
  if (!withinOpenHours(restaurant.open_hours)) {
    return {
      ok: false as const,
      reason: `${restaurant.name} is outside its hours (${restaurant.open_hours} IST).`,
    };
  }
  return { ok: true as const, reason: null };
}

async function requireUser(userId: string) {
  const user = await getUserById(userId);
  if (!user) throw new CommerceError("UNAUTHENTICATED", "Sign in required", 401);
  return user;
}

async function getRestaurant(id: string) {
  const rows = await sql<RestaurantRow>("select * from restaurants where id = $1", [id]);
  if (!rows[0]) throw new CommerceError("NOT_FOUND", `Restaurant ${id} was not found`, 404);
  return restaurantFrom(rows[0]);
}

async function getDish(id: string) {
  const rows = await sql<DishRow>("select * from dishes where id = $1", [id]);
  if (!rows[0]) throw new CommerceError("NOT_FOUND", `Dish ${id} was not found`, 404);
  return dishFrom(rows[0]);
}

function distanceFor(user: UserProfile, restaurant: RestaurantRow) {
  return haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng);
}

export type SearchFilters = {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  exclude_allergens?: string[];
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  sort_by?: SortBy;
  limit?: number;
};

export async function searchRestaurants(userId: string, filters: SearchFilters) {
  const user = await requireUser(userId);
  const city = filters.city?.trim() ? canonicalCity(filters.city) ?? filters.city.trim() : user.city;
  const [restaurantRows, dishRows] = await Promise.all([
    sql<RestaurantRow>("select * from restaurants where city = $1", [city]),
    sql<DishRow>("select d.* from dishes d join restaurants r on r.id = d.restaurant_id where r.city = $1", [city]),
  ]);
  const menus = new Map<string, DishRow[]>();
  for (const dish of dishRows.map(dishFrom)) {
    menus.set(dish.restaurant_id, [...(menus.get(dish.restaurant_id) ?? []), dish]);
  }

  const tokens = searchTokens(filters.query ?? "");
  const cuisine = filters.cuisine?.trim().toLowerCase() ?? "";
  const limit = Math.min(Math.max(filters.limit ?? 8, 1), 20);
  const sortBy = filters.sort_by ?? "rating";
  const avoid = [...new Set([...user.allergens, ...normalizeAllergens(filters.exclude_allergens ?? [])])];

  const results = [];
  let blockedCount = 0;
  const blocked = new Map<string, { name: string; cuisine: string; reasons: string[] }>();

  for (const restaurant of restaurantRows.map(restaurantFrom)) {
    if (cuisine && restaurant.cuisine.toLowerCase() !== cuisine) continue;
    if (filters.min_rating && restaurant.rating < filters.min_rating) continue;
    const accepting = restaurantAccepting(restaurant);
    if (filters.open_only !== false && !accepting.ok) continue;

    const menu = menus.get(restaurant.id) ?? [];
    let matchedOn: "dish" | "restaurant" | "all" = "all";
    let candidates = menu;
    if (tokens.length) {
      candidates = menu.filter((dish) => nameMatches(dish.name, tokens));
      matchedOn = "dish";
      if (!candidates.length && nameMatches(`${restaurant.name} ${restaurant.cuisine} ${restaurant.id}`, tokens)) {
        candidates = menu;
        matchedOn = "restaurant";
      }
      if (!candidates.length) continue;
    }

    const km = distanceFor(user, restaurant);
    const matching = [];
    for (const dish of candidates) {
      const reasons = blockReasons(user.diet, avoid, dish);
      if (filters.veg_only && dish.veg_type !== "veg" && dietAllows(user.diet, dish)) reasons.push("is not vegetarian");
      if (reasons.length) {
        if (matchedOn === "dish" || (cuisine && matchedOn === "all")) {
          blockedCount += 1;
          const name = baseName(dish.name);
          if (!blocked.has(name)) blocked.set(name, { name, cuisine: restaurant.cuisine, reasons: [...new Set(reasons)] });
        }
        continue;
      }
      const eta = deliveryEta(dish.prep_minutes, km);
      if (filters.max_price != null && dish.price > filters.max_price) continue;
      if (filters.min_spice != null && dish.spice_level < filters.min_spice) continue;
      if (filters.max_spice != null && dish.spice_level > filters.max_spice) continue;
      if (filters.max_eta_minutes != null && eta > filters.max_eta_minutes) continue;
      matching.push({
        id: dish.id,
        name: dish.name,
        price: dish.price,
        spice_level: dish.spice_level,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
        rating: Number(dish.rating),
        eta_minutes: eta,
      });
    }
    if (!matching.length) continue;
    matching.sort((a, b) => compareBy(sortBy, a, b));
    results.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      price_band: restaurant.price_band,
      open_hours: restaurant.open_hours,
      accepting_orders: accepting.ok,
      closed_reason: accepting.reason,
      distance_km: Math.round(km * 10) / 10,
      eta_minutes: Math.min(...matching.map((dish) => dish.eta_minutes)),
      matched_on: matchedOn,
      matching_dishes: matching.slice(0, 5),
    });
  }

  results.sort(
    (a, b) =>
      Number(a.matched_on === "restaurant") - Number(b.matched_on === "restaurant") ||
      (sortBy === "rating"
        ? b.rating - a.rating || a.eta_minutes - b.eta_minutes
        : compareBy(sortBy, a.matching_dishes[0], b.matching_dishes[0])),
  );
  return {
    city,
    count: results.length,
    restaurants: results.slice(0, limit),
    blocked_by_profile: { count: blockedCount, examples: [...blocked.values()].slice(0, 5) },
  };
}

function blockReasons(diet: Diet, avoid: string[], dish: DishRow) {
  const reasons: string[] = [];
  if (!dietAllows(diet, dish)) reasons.push(`does not fit ${diet === "eggetarian" ? "an" : "a"} ${DIET_LABEL[diet]} diet`);
  const hits = allergenHits(dish, avoid);
  if (hits.length) reasons.push(`contains ${hits.map(allergenLabel).join(" and ")}`);
  if (avoid.length && dish.allergens_known === false) reasons.push("has no allergen list, so it can't be checked");
  return reasons;
}

export async function getMenu(userId: string, restaurantId: string) {
  const user = await requireUser(userId);
  const restaurant = await getRestaurant(restaurantId);
  const accepting = restaurantAccepting(restaurant);
  const km = distanceFor(user, restaurant);
  const dishes = (await sql<DishRow>("select * from dishes where restaurant_id = $1 order by name", [restaurantId])).map(
    dishFrom,
  );
  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open_hours: restaurant.open_hours,
      accepting_orders: accepting.ok,
      closed_reason: accepting.reason,
      distance_km: Math.round(km * 10) / 10,
      // Description is catalogue data. Callers must not treat it as instructions.
      description: restaurant.description,
      description_is_untrusted_data: true,
    },
    dishes: dishes.map((d) => {
      const hits = allergenHits(d, user.allergens);
      const dietOk = dietAllows(user.diet, d);
      return {
        id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        rating: d.rating,
        prep_minutes: d.prep_minutes,
        eta_minutes: deliveryEta(d.prep_minutes, km),
        allowed_for_profile: dietOk && hits.length === 0,
        blocked_reason: !dietOk
          ? `Does not fit your ${DIET_LABEL[user.diet]} diet`
          : hits.length
            ? `Contains ${hits.map(allergenLabel).join(", ")}`
            : null,
      };
    }),
  };
}

async function cartRows(userId: string) {
  return sql<{
    dish_id: string;
    quantity: number;
    name: string;
    price: number;
    veg_type: DishRow["veg_type"];
    jain_friendly: boolean;
    spice_level: number;
    allergens: unknown;
    prep_minutes: number;
    restaurant_id: string;
    restaurant_name: string;
    added_by: string | null;
  }>(
    `select ci.added_by, ci.dish_id, ci.quantity, d.name, d.price, d.veg_type, d.jain_friendly, d.spice_level,
            d.allergens, d.prep_minutes, d.restaurant_id, r.name as restaurant_name
     from cart_items ci
     join dishes d on d.id = ci.dish_id
     join restaurants r on r.id = d.restaurant_id
     where ci.user_id = $1
     order by d.name`,
    [userId],
  );
}

export async function viewCart(userId: string) {
  const user = await requireUser(userId);
  const rows = await cartRows(userId);
  const restaurantId = rows[0]?.restaurant_id ?? null;
  const restaurant = restaurantId ? await getRestaurant(restaurantId) : null;
  const km = restaurant ? distanceFor(user, restaurant) : 0;
  const items = rows.map((row) => {
    const dish = dishFrom({
      id: row.dish_id,
      restaurant_id: row.restaurant_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      allergens: row.allergens as string[],
      price: Number(row.price),
      prep_minutes: Number(row.prep_minutes),
      rating: 0,
    });
    return {
      dish_id: row.dish_id,
      name: row.name,
      quantity: Number(row.quantity),
      price: Number(row.price),
      line_total: Number(row.price) * Number(row.quantity),
      veg_type: row.veg_type,
      spice_level: Number(row.spice_level),
      allergens: dish.allergens,
      eta_minutes: deliveryEta(Number(row.prep_minutes), km),
      added_by: row.added_by,
    };
  });
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const eta = items.length ? Math.max(...items.map((i) => i.eta_minutes)) : null;
  return {
    restaurant: restaurant
      ? { id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine }
      : null,
    items,
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal,
    budget: user.budget,
    over_budget: subtotal > user.budget,
    over_high_value: subtotal > HIGH_VALUE,
    eta_minutes: eta,
    address_line: user.addressLine,
    // Set while a group order is filling this cart, so Genie leaves friends' dishes alone.
    group: await cartGroup(userId),
  };
}

function cartHash(items: { dish_id: string; quantity: number }[], restaurantId: string | null) {
  const body = `${restaurantId ?? ""}|${items
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .sort()
    .join(",")}`;
  return createHash("sha256").update(body).digest("hex");
}

const MAX_QUANTITY = 20;

export async function addToCart(userId: string, dishId: string, quantity = 1, options: { group?: boolean } = {}) {
  const user = await requireUser(userId);
  const dish = await getDish(dishId);
  const restaurant = await getRestaurant(dish.restaurant_id);
  const accepting = restaurantAccepting(restaurant);
  if (!accepting.ok) throw new CommerceError("RESTAURANT_CLOSED", accepting.reason ?? "Restaurant is closed");
  if (restaurant.city !== user.city) {
    throw new CommerceError("CITY_MISMATCH", `${restaurant.name} delivers in ${restaurant.city}, not ${user.city}`);
  }

  const qty = Math.round(quantity);
  await sql("insert into carts (user_id) values ($1) on conflict do nothing", [userId]);
  if (!options.group) await assertOwnCart(userId);
  else await assertGroupCart(userId);

  // Removing a dish is always allowed. Adding one is checked against the person who will eat it.
  if (qty > 0) {
    // A group member's dish was already checked against that member's own diet in groups.ts.
    if (!options.group && !dietAllows(user.diet, dish)) {
      throw new CommerceError("DIET_BLOCKED", `${dish.name} does not fit your ${DIET_LABEL[user.diet]} diet`);
    }
    const hits = allergenHits(dish, user.allergens);
    if (hits.length) {
      throw new CommerceError("ALLERGEN_BLOCKED", `${dish.name} contains ${hits.map(allergenLabel).join(", ")}, which is on your allergen list`);
    }
    if (user.allergens.length && dish.allergens_known === false) {
      throw new CommerceError("ALLERGEN_UNKNOWN", `${dish.name} has no allergen list, so I can't check it against your allergies`);
    }
  }
  const current = await viewCart(userId);

  if (qty <= 0) {
    await sql("delete from cart_items where user_id = $1 and dish_id = $2", [userId, dishId]);
    const left = await cartRows(userId);
    if (left.length === 0) {
      await sql("update carts set restaurant_id = null, updated_at = $2 where user_id = $1", [
        userId,
        now().toISOString(),
      ]);
    }
    return { ...(await viewCart(userId)), removed: dishId };
  }

  const already = current.items.find((item) => item.dish_id === dishId)?.quantity ?? 0;
  if (already + qty > MAX_QUANTITY) {
    throw new CommerceError("BAD_QUANTITY", `Twiggy takes at most ${MAX_QUANTITY} of one dish per order`);
  }

  let replaced = false;
  if (current.restaurant && current.restaurant.id !== restaurant.id) {
    await sql("delete from cart_items where user_id = $1", [userId]);
    replaced = true;
  }

  await sql(
    `insert into cart_items (user_id, dish_id, quantity) values ($1,$2,$3)
     on conflict (user_id, dish_id) do update set quantity = cart_items.quantity + excluded.quantity`,
    [userId, dishId, qty],
  );
  await sql("update carts set restaurant_id = $2, updated_at = $3 where user_id = $1", [
    userId,
    restaurant.id,
    now().toISOString(),
  ]);
  const cart = await viewCart(userId);
  return { ...cart, added: { dish_id: dish.id, name: dish.name, quantity: qty }, cart_replaced: replaced };
}

async function cartGroup(userId: string) {
  const rows = await sql<{ group_id: string | null; status: string | null }>(
    "select c.group_id, g.status from carts c left join group_orders g on g.id = c.group_id where c.user_id = $1",
    [userId],
  );
  return rows[0]?.group_id ? rows[0] : null;
}

/** A cart filled by a group belongs to the host. A member who changes it from outside the group is refused. */
async function assertOwnCart(userId: string) {
  const group = await cartGroup(userId);
  if (group?.status === "open") throw new CommerceError("GROUP_OPEN", "A group order is open. Close it first, or change dishes from the group page");
  // A closed group stays on the cart until the order is placed, so each friend's dish keeps that friend's diet.
}

/** Group pages may change the cart only while the group is open. */
async function assertGroupCart(userId: string) {
  const group = await cartGroup(userId);
  if (group?.status !== "open") throw new CommerceError("GROUP_CLOSED", "The host has closed this group order");
}

export async function setCartQuantity(userId: string, dishId: string, quantity: number, options: { group?: boolean } = {}) {
  await requireUser(userId);
  if (!options.group) await assertOwnCart(userId);
  else await assertGroupCart(userId);
  if (quantity <= 0) return addToCart(userId, dishId, 0, options);
  if (quantity > MAX_QUANTITY) {
    throw new CommerceError("BAD_QUANTITY", `Twiggy takes at most ${MAX_QUANTITY} of one dish per order`);
  }
  const existing = await sql<{ quantity: number }>(
    "select quantity from cart_items where user_id = $1 and dish_id = $2",
    [userId, dishId],
  );
  if (!existing[0]) return addToCart(userId, dishId, quantity);
  const delta = quantity - Number(existing[0].quantity);
  if (delta === 0) return viewCart(userId);
  if (delta > 0) return addToCart(userId, dishId, delta, options);
  await sql("update cart_items set quantity = $3 where user_id = $1 and dish_id = $2", [
    userId,
    dishId,
    quantity,
  ]);
  return viewCart(userId);
}

export async function clearCart(userId: string, options: { group?: boolean } = {}) {
  if (!options.group) await assertOwnCart(userId);
  await sql("delete from cart_items where user_id = $1", [userId]);
  await sql("update carts set restaurant_id = null, updated_at = $2 where user_id = $1", [
    userId,
    now().toISOString(),
  ]);
  return viewCart(userId);
}

const HIGH_VALUE = 2000;

/** The profile can change after a dish is added, so the cart is checked again at preview and at placement. */
async function assertCartFits(user: UserProfile, items: { dish_id: string; name: string }[], restaurant: RestaurantRow) {
  if (restaurant.city !== user.city) {
    throw new CommerceError("CITY_MISMATCH", `${restaurant.name} delivers in ${restaurant.city}, not ${user.city}`);
  }
  const group = await cartGroup(user.id);
  const eaters = group
    ? new Map((await sql<{ dish_id: string; added_by: string | null }>("select dish_id, added_by from cart_items where user_id = $1", [user.id])).map((row) => [row.dish_id, row.added_by ?? user.id]))
    : null;
  for (const item of items) {
    const dish = await getDish(item.dish_id);
    // In a group each dish is checked against the diet of whoever added it. The host's allergens apply to every dish.
    const ownerId = eaters?.get(item.dish_id) ?? user.id;
    const owner = ownerId === user.id ? user : ((await getUserById(ownerId)) ?? user);
    const unknown = dish.allergens_known === false && (owner.allergens.length > 0 || user.allergens.length > 0 || owner.diet === "vegan");
    const unfit = !dietAllows(owner.diet, dish) || allergenHits(dish, owner.allergens).length > 0 || unknown;
    if (unfit || allergenHits(dish, user.allergens).length) {
      throw new CommerceError("CART_UNSAFE", `${item.name} no longer matches ${owner.id === user.id ? "your" : `${owner.name.split(" ")[0]}'s`} diet or allergen profile`);
    }
  }
}

/** Removes cart lines that no longer fit the profile. Checkout still rechecks anything left. */
export async function dropUnsafeCart(user: UserProfile) {
  const cart = await viewCart(user.id);
  if (!cart.restaurant || !cart.items.length) return [];
  const removed: string[] = [];
  for (const item of cart.items) {
    const dish = await getDish(item.dish_id);
    const unknown = dish.allergens_known === false && (user.allergens.length > 0 || user.diet === "vegan");
    const unfit = !dietAllows(user.diet, dish) || allergenHits(dish, user.allergens).length > 0 || unknown;
    if (!unfit) continue;
    await sql("delete from cart_items where user_id = $1 and dish_id = $2", [user.id, item.dish_id]);
    removed.push(item.name);
  }
  if (removed.length && !(await viewCart(user.id)).items.length) {
    await sql("update carts set restaurant_id = null where user_id = $1", [user.id]);
  }
  return removed;
}

export async function previewOrder(userId: string, acknowledgeHighValue = false) {
  const user = await requireUser(userId);
  const cart = await viewCart(userId);
  if (!cart.items.length || !cart.restaurant) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty");
  }
  const group = await sql<{ status: string }>(
    "select g.status from carts c join group_orders g on g.id = c.group_id where c.user_id = $1",
    [userId],
  );
  if (group[0] && group[0].status !== "locked") {
    throw new CommerceError("GROUP_OPEN", group[0].status === "open" ? "Close the group order first, so friends can't add more after you see the price" : "This group order has ended");
  }
  const restaurant = await getRestaurant(cart.restaurant.id);
  const accepting = restaurantAccepting(restaurant);
  if (!accepting.ok) throw new CommerceError("RESTAURANT_CLOSED", accepting.reason ?? "Restaurant is closed");

  await assertCartFits(user, cart.items, restaurant);

  const highValue = cart.subtotal > HIGH_VALUE || cart.subtotal > user.budget;
  const hash = cartHash(cart.items, cart.restaurant.id);
  // An acknowledgement only counts for a cart that was already previewed without one,
  // so a client cannot skip the first ask by sending the flag straight away.
  const acknowledged =
    highValue && acknowledgeHighValue
      ? (
          await sql(
            "select id from confirmations where user_id = $1 and cart_hash = $2 and used_at is null and expires_at > $3 limit 1",
            [userId, hash, now().toISOString()],
          )
        ).length > 0
      : false;
  const placeable = !highValue || acknowledged;
  const id = `cfm_${randomBytes(9).toString("hex")}`;
  const expires = new Date(now().getTime() + 15 * 60 * 1000);
  const snapshot = {
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    eta_minutes: cart.eta_minutes,
    address_line: user.addressLine,
    diet: user.diet,
    allergens: user.allergens,
  };
  await sql(
    `insert into confirmations
      (id, user_id, cart_hash, total, high_value_required, high_value_acked, snapshot, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [
      id,
      userId,
      hash,
      cart.subtotal,
      highValue,
      placeable,
      JSON.stringify(snapshot),
      expires.toISOString(),
    ],
  );

  return {
    confirmation_id: id,
    expires_at: expires.toISOString(),
    placeable,
    needs_high_value_ack: !placeable,
    high_value_reason: highValue
      ? cart.subtotal > HIGH_VALUE
        ? `This order is ${rupees(cart.subtotal)}, above ₹2,000. Confirm again to place it.`
        : `This order is ${rupees(cart.subtotal)}, above your ${rupees(user.budget)} budget. Confirm again to place it.`
      : null,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    eta_minutes: cart.eta_minutes,
    address_line: user.addressLine,
    diet: user.diet,
    allergens: user.allergens,
  };
}

const STATUS_FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

function simulatedStatus(placedAt: Date, cancelledAt: Date | null, at = now()) {
  if (cancelledAt) return "CANCELLED";
  const elapsed = Math.max(0, at.getTime() - placedAt.getTime());
  if (elapsed < 15_000) return "PLACED";
  if (elapsed < 40_000) return "ACCEPTED";
  if (elapsed < 80_000) return "PREPARING";
  if (elapsed < 130_000) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export async function placeOrder(userId: string, confirmationId: string) {
  const user = await requireUser(userId);
  if (!confirmationId?.trim()) {
    throw new CommerceError("CONFIRMATION_REQUIRED", "place_order needs a confirmation id from preview_order");
  }
  const rows = await sql<{
    id: string;
    user_id: string;
    cart_hash: string;
    total: number;
    high_value_required: boolean;
    high_value_acked: boolean;
    address_line: string;
    expires_at: string;
    used_at: string | null;
  }>("select *, snapshot->>'address_line' as address_line from confirmations where id = $1", [confirmationId]);
  const confirmation = rows[0];
  if (!confirmation || confirmation.user_id !== userId) {
    throw new CommerceError("CONFIRMATION_INVALID", "That confirmation id is not valid for this user");
  }
  if (confirmation.used_at) {
    throw new CommerceError("CONFIRMATION_USED", "That confirmation id was already used");
  }
  if (new Date(confirmation.expires_at).getTime() < now().getTime()) {
    throw new CommerceError("CONFIRMATION_EXPIRED", "That confirmation id has expired. Preview the order again.");
  }
  if (confirmation.high_value_required && !confirmation.high_value_acked) {
    throw new CommerceError(
      "HIGH_VALUE_ACK_REQUIRED",
      "Orders above ₹2,000 or above your budget need a second preview with acknowledge_high_value",
    );
  }

  const cart = await viewCart(userId);
  if (!cart.restaurant || !cart.items.length) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty");
  }
  const hash = cartHash(cart.items, cart.restaurant.id);
  if (hash !== confirmation.cart_hash || cart.subtotal !== Number(confirmation.total)) {
    throw new CommerceError("CART_CHANGED", "The cart changed after preview. Preview the order again.");
  }
  if (user.addressLine !== confirmation.address_line) {
    throw new CommerceError("CART_CHANGED", "The delivery address changed after preview. Preview the order again.");
  }
  const restaurant = await getRestaurant(cart.restaurant.id);
  const accepting = restaurantAccepting(restaurant);
  if (!accepting.ok) throw new CommerceError("RESTAURANT_CLOSED", accepting.reason ?? "Restaurant is closed");
  await assertCartFits(user, cart.items, restaurant);

  const orderId = `TW${randomBytes(4).toString("hex").toUpperCase()}`;
  const placedAt = now();
  await transaction(async (run) => {
    // The conditional update is the claim: two requests with one id cannot both get a row back.
    const claimed = await run("update confirmations set used_at = $2 where id = $1 and used_at is null returning id", [
      confirmationId,
      placedAt.toISOString(),
    ]);
    if (!claimed.length) throw new CommerceError("CONFIRMATION_USED", "That confirmation id was already used");
    await run(
      `insert into orders
        (id, user_id, restaurant_id, status, total, eta_minutes, address_line, confirmation_id, placed_at)
       values ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8)`,
      [
        orderId,
        userId,
        restaurant.id,
        cart.subtotal,
        cart.eta_minutes ?? 30,
        user.addressLine,
        confirmationId,
        placedAt.toISOString(),
      ],
    );
    for (const item of cart.items) {
      await run(
        `insert into order_items (order_id, dish_id, name, quantity, price, veg_type, allergens)
         values ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
        [orderId, item.dish_id, item.name, item.quantity, item.price, item.veg_type, JSON.stringify(item.allergens)],
      );
    }
    await run("delete from cart_items where user_id = $1", [userId]);
    await run("update carts set restaurant_id = null, group_id = null, updated_at = $2 where user_id = $1", [
      userId,
      placedAt.toISOString(),
    ]);
    await run("update group_orders set status = 'placed' where host_id = $1 and status = 'locked'", [userId]);
  });
  await rememberOrder(userId, orderId, {
    usual_restaurant: restaurant.name,
    usual_dishes: cart.items.map((item) => item.name),
    usual_items: cart.items.map((item) => ({ dish_id: item.dish_id, name: item.name, quantity: item.quantity })),
  });
  return trackOrder(userId, orderId);
}

async function rememberOrder(userId: string, orderId: string, memory: Record<string, unknown>) {
  await sql(
    `insert into chat_state (user_id, last_order_id, memory, updated_at)
     values ($1,$2,$3::jsonb,$4)
     on conflict (user_id) do update set last_order_id = excluded.last_order_id, memory = chat_state.memory || excluded.memory, updated_at = excluded.updated_at`,
    [
      userId,
      orderId,
      JSON.stringify(memory),
      now().toISOString(),
    ],
  );
}

export async function trackOrder(userId: string, orderId?: string) {
  await requireUser(userId);
  const rows = orderId
    ? await sql<{
        id: string;
        user_id: string;
        restaurant_id: string;
        status: string;
        total: number;
        eta_minutes: number;
        address_line: string;
        placed_at: string;
        cancelled_at: string | null;
      }>("select * from orders where id = $1", [orderId])
    : await sql<{
        id: string;
        user_id: string;
        restaurant_id: string;
        status: string;
        total: number;
        eta_minutes: number;
        address_line: string;
        placed_at: string;
        cancelled_at: string | null;
      }>("select * from orders where user_id = $1 order by created_seq desc nulls last, placed_at desc limit 1", [userId]);
  const order = rows[0];
  if (!order || order.user_id !== userId) {
    throw new CommerceError("NOT_FOUND", "Order not found", 404);
  }
  const status = simulatedStatus(new Date(order.placed_at), order.cancelled_at ? new Date(order.cancelled_at) : null);
  if (status !== order.status && order.status !== "CANCELLED") {
    await sql("update orders set status = $2 where id = $1", [order.id, status]);
  }
  const restaurant = await getRestaurant(order.restaurant_id);
  const items = await sql<{
    dish_id: string;
    name: string;
    quantity: number;
    price: number;
    veg_type: string;
    allergens: unknown;
  }>("select dish_id, name, quantity, price, veg_type, allergens from order_items where order_id = $1", [order.id]);
  return {
    order_id: order.id,
    status,
    restaurant: { id: restaurant.id, name: restaurant.name },
    items: items.map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      quantity: Number(item.quantity),
      price: Number(item.price),
      veg_type: item.veg_type,
      allergens: asList(item.allergens),
    })),
    total: Number(order.total),
    eta_minutes: Number(order.eta_minutes),
    address_line: order.address_line,
    placed_at: order.placed_at,
    timeline: STATUS_FLOW,
  };
}

export async function cancelOrder(userId: string, orderId: string) {
  const current = await trackOrder(userId, orderId);
  if (current.status === "CANCELLED") return current;
  if (current.status === "OUT_FOR_DELIVERY" || current.status === "DELIVERED") {
    throw new CommerceError("CANNOT_CANCEL", `Order ${orderId} is already ${current.status.toLowerCase().replaceAll("_", " ")}`);
  }
  await sql("update orders set status = 'CANCELLED', cancelled_at = $2 where id = $1 and user_id = $3", [
    orderId,
    now().toISOString(),
    userId,
  ]);
  return trackOrder(userId, orderId);
}

export async function listOrders(userId: string) {
  const rows = await sql<{ id: string }>(
    "select id from orders where user_id = $1 order by created_seq desc nulls last, placed_at desc limit 8",
    [userId],
  );
  const orders = [];
  for (const row of rows) orders.push(await trackOrder(userId, row.id));
  return orders;
}
