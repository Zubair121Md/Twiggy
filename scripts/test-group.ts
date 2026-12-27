import { base, chat, newDiner, orders } from "./client";

let failures = 0;
function check(value: unknown, message: string) {
  if (!value) failures += 1;
  console.log(value ? "ok  " : "FAIL", message);
}

async function api(token: string, path: string, body?: unknown, method?: string) {
  const response = await fetch(`${base}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, data };
}

async function main() {
  const host = await newDiner({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 2000 });
  const friend = await newDiner({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 2000 });
  const vegetarian = await newDiner({ diet: "veg", allergens: ["dairy"], city: "Bengaluru", budget: 2000 });

  const started = await api(host, "/api/groups", {});
  const code = String(started.data.code ?? "");
  check(started.ok && code.length > 0, "host starts a group order");

  await api(friend, `/api/groups/${code}`, {});
  await api(vegetarian, `/api/groups/${code}`, {});

  const menu = await api(friend, `/api/groups/${code}/items?q=chicken`);
  const places = (menu.data.places ?? []) as { name: string; dishes: { id: string; name: string }[] }[];
  const dish = places[0]?.dishes[0];
  check(Boolean(dish), "a non-veg friend is shown a chicken dish");

  const added = await api(friend, `/api/groups/${code}/items`, { dish_id: dish?.id });
  const items = (added.data.items ?? []) as { name: string }[];
  check(added.ok && items.some((item) => item.name === dish?.name), "friend adds a dish the host's diet would refuse");

  const refused = await api(vegetarian, `/api/groups/${code}/items`, { dish_id: dish?.id });
  check(!refused.ok && /vegetarian/i.test(String(refused.data.error)), "a vegetarian friend cannot add that chicken");

  const hostEdit = await api(host, "/api/cart", { dish_id: dish?.id });
  check(!hostEdit.ok && /group order is open/i.test(String(hostEdit.data.error)), "the host's own cart stays locked while the group is open");

  const closed = await api(host, `/api/groups/${code}`, { action: "close" });
  check(closed.data.status === "locked", "host closes the group");
  const kept = await chat(host, "what should I eat?");
  check(kept.cart.items.some((item) => item.name === dish?.name), "a weather suggestion does not replace a closed group cart");
  const late = await api(friend, `/api/groups/${code}/items`, { dish_id: dish?.id });
  check(!late.ok, "a friend cannot add a dish after the group is closed");

  const preview = await chat(host, "check out");
  check(preview.awaitingConfirmation && !preview.orderId, "checkout shows a price and waits");
  check(preview.cart.items.some((item) => item.name === dish?.name), "the friend's dish is still in the cart");
  check(/yes/i.test(preview.reply), "Genie asks for a yes");

  const placed = await chat(host, "yes");
  const second = placed.awaitingConfirmation ? await chat(host, "yes") : placed;
  const order = (await orders(host))[0];
  check(Boolean(order?.items.some((item) => item.name === dish?.name)), "the placed group order still contains the friend's dish");
  check(Boolean(second.orderId || order), "the host can place the group order");

  const sky = await chat(await newDiner({ diet: "veg", city: "Bengaluru", budget: 800 }), "what should I eat?");
  check(/\d+°C/.test(sky.reply), "a weather suggestion names the temperature");
  check(sky.awaitingConfirmation || sky.askedQuestion || sky.cart.items.length > 0, "a weather suggestion offers a dish");

  if (failures) {
    console.error(`${failures} group checks failed`);
    process.exit(1);
  }
  console.log("group and weather checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
