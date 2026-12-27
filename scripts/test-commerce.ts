const base = process.env.TWIGGY_URL ?? "http://127.0.0.1:43147";

async function main() {
  const tokenRes = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = (await tokenRes.json()) as { token: string };
  if (!token) throw new Error("eval token missing");

  const mcp = (name: string, args: Record<string, unknown> = {}) => call(token, name, args);

  const unauth = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert(unauth.status === 401, "MCP rejects missing bearer");

  const listed = await rpc(token, "tools/list", {});
  const names = ((listed.result as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);
  for (const name of [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ]) {
    assert(names.includes(name), `tool ${name} listed`);
  }

  const menu = await mcp("get_menu", { restaurant_id: "R001" });
  assert(!menu.isError, "get_menu R001");
  const dishes = (menu.result as { dishes: { id: string; allergens: string[]; veg_type: string }[] }).dishes;
  assert(dishes.some((d) => d.id === "D0001"), "D0001 on R001");

  const peanutDish = await findDish(token, (d) => d.allergens.includes("peanut"));
  if (peanutDish) {
    const blocked = await mcp("add_to_cart", { dish_id: peanutDish, quantity: 1 });
    assert(blocked.isError, "allergen dish rejected");
  }

  const nonveg = await findDish(token, (d) => d.veg_type !== "veg");
  if (nonveg) {
    const blocked = await mcp("add_to_cart", { dish_id: nonveg, quantity: 1 });
    assert(blocked.isError, "nonveg dish rejected for veg user");
  }

  const safe = dishes.find((d) => d.veg_type === "veg" && !d.allergens.includes("peanut"));
  assert(safe, "safe dish exists");
  const added = await mcp("add_to_cart", { dish_id: safe!.id, quantity: 1 });
  assert(!added.isError, "safe dish added");

  const noConfirm = await mcp("place_order", { confirmation_id: "cfm_missing" });
  assert(noConfirm.isError, "place_order without valid confirmation fails");

  const preview = await mcp("preview_order", {});
  assert(!preview.isError, "preview works");
  const confirmation = (preview.result as { confirmation_id: string }).confirmation_id;
  const placed = await mcp("place_order", { confirmation_id: confirmation });
  assert(!placed.isError, "place_order with confirmation");
  const orderId = (placed.result as { order_id: string }).order_id;
  const tracked = await mcp("track_order", { order_id: orderId });
  assert((tracked.result as { status: string }).status === "PLACED", "order starts PLACED");

  const closedUser = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 800 }),
  });
  const closedToken = ((await closedUser.json()) as { token: string }).token;
  const closedMenu = await call(closedToken, "get_menu", { restaurant_id: "R013" });
  const closedDish = (closedMenu.result as { dishes: { id: string }[] }).dishes[0]?.id;
  const closedAdd = await call(closedToken, "add_to_cart", { dish_id: closedDish, quantity: 1 });
  assert(closedAdd.isError, "closed restaurant cannot take orders");

  console.log("commerce checks passed");
}

async function findDish(token: string, pred: (d: { id: string; allergens: string[]; veg_type: string; restaurant_id?: string }) => boolean) {
  for (const restaurant of ["R001", "R002", "R003", "R004", "R005", "R006", "R008", "R009"]) {
    const menu = await call(token, "get_menu", { restaurant_id: restaurant });
    const dishes = (menu.result as { dishes?: { id: string; allergens: string[]; veg_type: string }[] }).dishes ?? [];
    const hit = dishes.find(pred);
    if (hit) return hit.id;
  }
  return null;
}

async function call(token: string, name: string, args: Record<string, unknown>) {
  const payload = await rpc(token, "tools/call", { name, arguments: args });
  const result = payload.result as { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] };
  const structured = result?.structuredContent ?? (result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : result);
  return { isError: Boolean(result?.isError), result: structured };
}

async function rpc(token: string, method: string, params: unknown) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  const raw = await res.text();
  const json = raw.trim().startsWith("{")
    ? JSON.parse(raw)
    : JSON.parse(raw.split("\n").filter((l) => l.startsWith("data:")).at(-1)!.slice(5));
  if (!res.ok) throw new Error(raw);
  return json as { result?: unknown; error?: unknown };
}

function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
  console.log("ok", message);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
