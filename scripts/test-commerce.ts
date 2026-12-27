import { base, editProfile, mcpClient, newDiner } from "./client";

let failures = 0;
function check(value: unknown, message: string) {
  if (!value) failures += 1;
  console.log(value ? "ok  " : "FAIL", message);
}

type MenuDish = { id: string; name: string; price: number; allergens: string[]; veg_type: string; allowed_for_profile: boolean };

async function main() {
  const anonymous = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  check(anonymous.status === 401, "MCP refuses a request without a token");

  const token = await newDiner({ diet: "veg", allergens: ["peanut"], budget: 500 });
  const { client, call } = await mcpClient(token);
  const { tools } = await client.listTools();
  const expected = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];
  check(JSON.stringify(tools.map((tool) => tool.name).sort()) === JSON.stringify(expected), "all eight tools are listed");
  check(tools.every((tool) => tool.inputSchema && tool.outputSchema), "every tool has input and output schemas");

  const plural = await call("search_restaurants", { query: "masala dosas" });
  check(plural.data.count > 0, "search understands plurals");
  const byCuisine = await call("search_restaurants", { query: "south indian" });
  check(byCuisine.data.count > 0, "search by cuisine name returns dishes");
  const limits = await call("search_restaurants", { max_price: 300, min_spice: 4, max_eta_minutes: 40, exclude_allergens: ["dairy"] });
  const found = limits.data.restaurants.flatMap((place: { matching_dishes: unknown[] }) => place.matching_dishes) as {
    price: number; spice_level: number; eta_minutes: number; veg_type: string; allergens: string[];
  }[];
  check(
    found.length > 0 &&
      found.every((dish) => dish.price <= 300 && dish.spice_level >= 4 && dish.eta_minutes <= 40 && dish.veg_type === "veg" && !dish.allergens.some((name) => ["peanut", "dairy"].includes(name))),
    "search respects price, spice, ETA, diet, and allergens",
  );
  const blocked = await call("search_restaurants", { query: "bhel puri" });
  check(blocked.data.count === 0 && /peanut/.test(JSON.stringify(blocked.data.blocked_by_profile)), "search says why a dish is hidden");

  const menu = (await call("get_menu", { restaurant_id: "R001" })).data as { dishes: MenuDish[] };
  const safe = menu.dishes.find((dish) => dish.allowed_for_profile && dish.price < 450)!;
  const places = (await call("search_restaurants", { limit: 20 })).data.restaurants as { id: string }[];
  const dishes: MenuDish[] = [];
  for (const place of places) dishes.push(...((await call("get_menu", { restaurant_id: place.id })).data.dishes as MenuDish[]));
  const peanut = await call("add_to_cart", { dish_id: dishes.find((dish) => dish.veg_type === "veg" && dish.allergens.includes("peanut"))!.id });
  check(peanut.isError && peanut.data.code === "ALLERGEN_BLOCKED", "cart refuses an allergen");
  const meat = await call("add_to_cart", { dish_id: dishes.find((dish) => dish.veg_type !== "veg")!.id });
  check(meat.isError && meat.data.code === "DIET_BLOCKED", "cart refuses a dish that breaks the diet");
  const closed = (await call("get_menu", { restaurant_id: "R013" })).data as { dishes: MenuDish[] };
  const shut = await call("add_to_cart", { dish_id: closed.dishes[0].id });
  check(shut.isError && shut.data.code === "RESTAURANT_CLOSED", "cart refuses a closed restaurant");
  const unknown = await call("add_to_cart", { dish_id: "D9999" });
  check(unknown.isError && unknown.data.code === "NOT_FOUND", "an unknown dish returns a readable error");

  await call("add_to_cart", { dish_id: safe.id, quantity: 3 });
  const set = await call("add_to_cart", { dish_id: safe.id, quantity: 1, mode: "set" });
  check(set.data.items[0].quantity === 1, "mode set replaces the quantity");

  const invented = await call("place_order", { confirmation_id: "cfm_invented" });
  check(invented.isError && invented.data.code === "CONFIRMATION_INVALID", "an invented confirmation id is refused");

  const stale = (await call("preview_order")).data.confirmation_id;
  await call("add_to_cart", { dish_id: safe.id, quantity: 2, mode: "set" });
  const changed = await call("place_order", { confirmation_id: stale });
  check(changed.isError && changed.data.code === "CART_CHANGED", "a confirmation dies when the cart changes");

  await call("add_to_cart", { dish_id: safe.id, quantity: 1, mode: "set" });
  const id = (await call("preview_order")).data.confirmation_id;
  const other = await mcpClient(await newDiner({}));
  const stolen = await other.call("place_order", { confirmation_id: id });
  check(stolen.isError && stolen.data.code === "CONFIRMATION_INVALID", "another user cannot use the confirmation");

  const race = await Promise.all(Array.from({ length: 8 }, () => call("place_order", { confirmation_id: id })));
  const placed = race.filter((result) => !result.isError);
  check(placed.length === 1, `8 parallel requests with one confirmation place 1 order (got ${placed.length})`);
  check((await call("view_cart")).data.items.length === 0, "the cart is empty after ordering");
  const orderId = placed[0].data.order_id;
  check((await call("track_order", { order_id: orderId })).data.status === "PLACED", "a new order starts as PLACED");
  check((await other.call("track_order", { order_id: orderId })).isError, "another user cannot see the order");
  check((await call("cancel_order", { order_id: orderId })).data.status === "CANCELLED", "a new order can be cancelled");

  await call("add_to_cart", { dish_id: safe.id, quantity: 20 });
  const early = await call("preview_order", { acknowledge_high_value: true });
  check(early.data.placeable === false, "a large order cannot be acknowledged before its first preview");
  const refused = await call("place_order", { confirmation_id: early.data.confirmation_id });
  check(refused.isError && refused.data.code === "HIGH_VALUE_ACK_REQUIRED", "a large order is refused without the second ask");
  const second = await call("preview_order", { acknowledge_high_value: true });
  check(second.data.placeable === true, "the second preview can be placed");
  const over = await call("add_to_cart", { dish_id: safe.id, quantity: 1 });
  check(over.isError && over.data.code === "BAD_QUANTITY", "more than 20 of one dish is refused");

  const late = await newDiner({});
  const changing = await mcpClient(late);
  await changing.call("add_to_cart", { dish_id: dishes.find((dish) => dish.veg_type === "veg" && dish.allergens.includes("peanut") && dish.price <= 500)!.id });
  const before = (await changing.call("preview_order")).data.confirmation_id;
  await editProfile(late, { addressLine: "7 New Street" });
  const moved = await changing.call("place_order", { confirmation_id: before });
  check(moved.isError && moved.data.code === "CART_CHANGED", "a confirmation dies when the address changes");
  const again = (await changing.call("preview_order")).data.confirmation_id;
  await editProfile(late, { allergens: ["peanut"] });
  const unsafe = await changing.call("place_order", { confirmation_id: again });
  const left = await changing.call("view_cart");
  check(unsafe.isError && left.data.items.length === 0, "an allergy added after the preview stops the order");
  await changing.call("add_to_cart", { dish_id: safe.id, quantity: 1 });
  await editProfile(late, { allergens: [], city: "Pune" });
  const away = await changing.call("preview_order");
  check(away.isError && away.data.code === "CITY_MISMATCH", "a cart from the old city is refused after a move");

  await changing.client.close();
  await client.close();
  await other.client.close();
  if (failures) throw new Error(`${failures} checks failed`);
  console.log("commerce checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
