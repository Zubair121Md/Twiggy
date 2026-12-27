import { randomBytes } from "node:crypto";
import { getUserById } from "./auth";
import { now } from "./clock";
import {
  CommerceError,
  addToCart,
  allergenHits,
  clearCart,
  dietAllows,
  restaurantAccepting,
  setCartQuantity,
  viewCart,
} from "./commerce";
import { sql, transaction } from "./db";
import { DIET_LABEL, allergenLabel, type DishRow, type RestaurantRow, type UserProfile } from "./types";

type GroupRow = { id: string; code: string; host_id: string; status: "open" | "locked" | "placed" | "cancelled" };

const newCode = () => randomBytes(5).toString("hex");

async function groupByCode(code: string) {
  const rows = await sql<GroupRow>("select * from group_orders where code = $1", [code.toLowerCase()]);
  if (!rows[0]) throw new CommerceError("NOT_FOUND", "This group order link is not valid", 404);
  return rows[0];
}

/** The host's open or closed-for-ordering group, if any. */
export async function activeGroup(hostId: string) {
  const rows = await sql<GroupRow>(
    "select * from group_orders where host_id = $1 and status in ('open', 'locked') order by created_at desc limit 1",
    [hostId],
  );
  return rows[0] ?? null;
}

/** Starts a group order on the host's cart. Friends join with the link and add dishes for themselves. */
export async function startGroup(hostId: string) {
  const open = await activeGroup(hostId);
  if (open) return groupView(open.code, hostId);
  const id = `grp_${randomBytes(8).toString("hex")}`;
  const code = newCode();
  await transaction(async (run) => {
    await run("insert into group_orders (id, code, host_id, created_at) values ($1, $2, $3, $4)", [id, code, hostId, now().toISOString()]);
    await run("insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing", [id, hostId]);
    await run("insert into carts (user_id) values ($1) on conflict do nothing", [hostId]);
    await run("update carts set group_id = $2 where user_id = $1", [hostId, id]);
    await run("update cart_items set added_by = $1 where user_id = $1 and added_by is null", [hostId]);
  });
  return groupView(code, hostId);
}

async function memberOf(group: GroupRow, userId: string) {
  const rows = await sql("select 1 from group_members where group_id = $1 and user_id = $2", [group.id, userId]);
  return rows.length > 0 || group.host_id === userId;
}

export async function joinGroup(code: string, userId: string) {
  const group = await groupByCode(code);
  if (group.status !== "open" && !(await memberOf(group, userId))) {
    throw new CommerceError("GROUP_CLOSED", "This group order is no longer taking dishes");
  }
  await sql("insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing", [group.id, userId]);
  return groupView(code, userId);
}

/**
 * Adds a dish to the host's cart for one member. The dish must suit that member's diet and
 * allergens and the host's allergens, because the dishes arrive together.
 */
export async function addGroupItem(code: string, userId: string, dishId: string, quantity: number) {
  const group = await groupByCode(code);
  if (!(await memberOf(group, userId))) throw new CommerceError("NOT_MEMBER", "Join the group order first", 403);
  if (group.status !== "open") throw new CommerceError("GROUP_CLOSED", "The host has closed this group order");
  const [member, host] = await Promise.all([getUserById(userId), getUserById(group.host_id)]);
  if (!member || !host) throw new CommerceError("UNAUTHENTICATED", "Sign in required", 401);

  const dishes = await sql<DishRow>("select * from dishes where id = $1", [dishId]);
  const dish = dishes[0];
  if (!dish) throw new CommerceError("NOT_FOUND", `Dish ${dishId} was not found`, 404);
  const allergens = Array.isArray(dish.allergens) ? dish.allergens : (JSON.parse(String(dish.allergens)) as string[]);
  const full = { ...dish, allergens };
  if (!dietAllows(member.diet, full)) throw new CommerceError("DIET_BLOCKED", `${dish.name} does not fit your ${DIET_LABEL[member.diet]} diet`);
  const mine = allergenHits(full, member.allergens);
  if (mine.length) throw new CommerceError("ALLERGEN_BLOCKED", `${dish.name} contains ${mine.map(allergenLabel).join(", ")}, which is on your allergen list`);
  const hosts = userId === host.id ? [] : allergenHits(full, host.allergens);
  if (hosts.length) {
    throw new CommerceError("ALLERGEN_BLOCKED", `${dish.name} contains ${hosts.map(allergenLabel).join(", ")}, and ${host.name.split(" ")[0]} is allergic to it`);
  }

  const cart = await viewCart(host.id);
  if (cart.restaurant && cart.restaurant.id !== dish.restaurant_id) {
    throw new CommerceError("ONE_RESTAURANT", `This group is ordering from ${cart.restaurant.name}. Pick a dish from there.`);
  }
  const qty = Math.max(1, Math.min(20, Math.round(quantity)));
  // addToCart applies the host's profile, opening hours, city, and the limit of 20.
  await addToCart(host.id, dish.id, qty, { group: true });
  await sql("update cart_items set added_by = $3 where user_id = $1 and dish_id = $2", [host.id, dish.id, userId]);
  return groupView(code, userId);
}

/** A member can remove only the dishes they added. */
export async function removeGroupItem(code: string, userId: string, dishId: string) {
  const group = await groupByCode(code);
  if (!(await memberOf(group, userId))) throw new CommerceError("NOT_MEMBER", "Join the group order first", 403);
  if (group.status !== "open") throw new CommerceError("GROUP_CLOSED", "The host has closed this group order");
  const rows = await sql<{ added_by: string | null }>("select added_by from cart_items where user_id = $1 and dish_id = $2", [group.host_id, dishId]);
  if (!rows[0]) return groupView(code, userId);
  if ((rows[0].added_by ?? group.host_id) !== userId && group.host_id !== userId) {
    throw new CommerceError("NOT_YOURS", "You can remove only dishes you added");
  }
  await setCartQuantity(group.host_id, dishId, 0, { group: true });
  return groupView(code, userId);
}

/** The host stops new dishes and can then preview and order. Reopening lets friends add again. */
export async function setGroupOpen(hostId: string, open: boolean) {
  const group = await activeGroup(hostId);
  if (!group) throw new CommerceError("NOT_FOUND", "You have no group order", 404);
  if (group.status === (open ? "open" : "locked")) return groupView(group.code, hostId);
  await sql("update group_orders set status = $2 where id = $1", [group.id, open ? "open" : "locked"]);
  return groupView(group.code, hostId);
}

/** The host ends the group without ordering. The cart is emptied. */
export async function cancelGroup(hostId: string) {
  const group = await activeGroup(hostId);
  if (!group) throw new CommerceError("NOT_FOUND", "You have no group order", 404);
  await sql("update group_orders set status = 'cancelled' where id = $1", [group.id]);
  await sql("update carts set group_id = null where user_id = $1", [hostId]);
  await clearCart(hostId, { group: true });
  return { ok: true };
}

export async function groupView(code: string, viewerId: string) {
  const group = await groupByCode(code);
  if (!(await memberOf(group, viewerId))) throw new CommerceError("NOT_MEMBER", "Join this group order to see it", 403);
  const host = (await getUserById(group.host_id))!;
  const members = await sql<{ id: string; name: string }>(
    "select u.id, u.name from group_members m join users u on u.id = m.user_id where m.group_id = $1 order by m.joined_at",
    [group.id],
  );
  const lines = await sql<{ dish_id: string; name: string; price: number; quantity: number; veg_type: string; added_by: string | null; added_by_name: string | null }>(
    `select ci.dish_id, d.name, d.price, ci.quantity, d.veg_type, ci.added_by, u.name as added_by_name
     from cart_items ci join dishes d on d.id = ci.dish_id left join users u on u.id = ci.added_by
     where ci.user_id = $1 order by u.name, d.name`,
    [host.id],
  );
  const cart = await viewCart(host.id);
  return {
    code: group.code,
    status: group.status,
    is_host: viewerId === host.id,
    host: { name: host.name, city: host.city },
    restaurant: cart.restaurant,
    eta_minutes: cart.eta_minutes,
    members: members.map((member) => ({ name: member.name, is_you: member.id === viewerId, is_host: member.id === host.id })),
    items: lines.map((line) => ({
      dish_id: line.dish_id,
      name: line.name,
      quantity: Number(line.quantity),
      line_total: Number(line.price) * Number(line.quantity),
      veg_type: line.veg_type,
      added_by: line.added_by_name ?? host.name,
      yours: (line.added_by ?? host.id) === viewerId,
    })),
    subtotal: cart.subtotal,
  };
}

/** Dishes a member can add: the group's restaurant if one is chosen, filtered by the member's own rules. */
export async function groupMenu(code: string, viewerId: string, query: string) {
  const group = await groupByCode(code);
  if (!(await memberOf(group, viewerId))) throw new CommerceError("NOT_MEMBER", "Join this group order to see it", 403);
  const [member, host] = await Promise.all([getUserById(viewerId), getUserById(group.host_id)]);
  const cart = await viewCart(host!.id);
  const restaurants = cart.restaurant
    ? await sql<RestaurantRow>("select * from restaurants where id = $1", [cart.restaurant.id])
    : await sql<RestaurantRow>("select * from restaurants where city = $1 order by rating desc limit 12", [host!.city]);
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 2);
  const places = [];
  for (const place of restaurants) {
    const open = restaurantAccepting({ ...place, is_open: Boolean(place.is_open) });
    if (!open.ok) continue;
    const dishes = await sql<DishRow>("select * from dishes where restaurant_id = $1 order by rating desc", [place.id]);
    const allowed = dishes
      .map((dish) => ({ ...dish, allergens: Array.isArray(dish.allergens) ? dish.allergens : (JSON.parse(String(dish.allergens)) as string[]) }))
      .filter((dish) => dietAllows(member!.diet, dish) && !allergenHits(dish, [...member!.allergens, ...host!.allergens]).length)
      .filter((dish) => !words.length || words.every((word) => `${dish.name} ${place.cuisine}`.toLowerCase().includes(word)))
      .slice(0, cart.restaurant ? 25 : 3)
      .map((dish) => ({ id: dish.id, name: dish.name, price: Number(dish.price), veg_type: dish.veg_type, spice_level: dish.spice_level }));
    if (allowed.length) places.push({ id: place.id, name: place.name, cuisine: place.cuisine, dishes: allowed });
  }
  return { restaurant_locked: Boolean(cart.restaurant), places };
}

export type GroupProfile = UserProfile;
