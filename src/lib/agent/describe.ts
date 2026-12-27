import { rupees } from "../money";

type Loose = Record<string, unknown>;

/** Turns one tool call into a sentence a diner can read. The raw arguments never reach the page. */
export function describeStep(tool: string, args: Loose, result: unknown, isError: boolean): string {
  const data = (result && typeof result === "object" ? result : {}) as Loose;
  if (isError) return `${FAILED[tool] ?? "A step failed"}: ${typeof data.error === "string" ? data.error : "no reason given"}`;

  switch (tool) {
    case "search_restaurants": {
      const count = Number(data.count ?? 0);
      return `Searched for ${searchPhrase(args)}: ${count === 0 ? "no matches" : `${count} ${count === 1 ? "place" : "places"}`}`;
    }
    case "get_menu":
      return `Read the menu at ${nameOf(data.restaurant)}`;
    case "add_to_cart": {
      const items = (data.items ?? []) as { dish_id: string; name: string; quantity: number }[];
      const line = items.find((item) => item.dish_id === args.dish_id);
      if (!line) return "Removed a dish from the cart";
      return args.mode === "set" ? `Put ${line.quantity} × ${line.name} in the cart` : `Added ${Number(args.quantity ?? 1)} × ${line.name}`;
    }
    case "view_cart": {
      const lines = ((data.items ?? []) as unknown[]).length;
      return lines ? `Checked the cart: ${rupees(Number(data.subtotal))}` : "Checked the cart: empty";
    }
    case "preview_order":
      return data.placeable
        ? `Priced the order at ${rupees(Number(data.subtotal))} and got a confirmation id`
        : `Priced the order at ${rupees(Number(data.subtotal))}: needs a second yes`;
    case "place_order":
      return `Placed order ${data.order_id}`;
    case "track_order":
      return `Checked order ${data.order_id}: ${String(data.status ?? "").replaceAll("_", " ").toLowerCase()}`;
    case "cancel_order":
      return `Cancelled order ${data.order_id}`;
    default:
      return tool.replaceAll("_", " ");
  }
}

const FAILED: Record<string, string> = {
  search_restaurants: "Search failed",
  get_menu: "Could not read the menu",
  add_to_cart: "Could not change the cart",
  view_cart: "Could not read the cart",
  preview_order: "Could not price the order",
  place_order: "Order not placed",
  track_order: "Could not find the order",
  cancel_order: "Could not cancel",
};

function nameOf(value: unknown) {
  return (value as { name?: string } | undefined)?.name ?? "the restaurant";
}

function searchPhrase(args: Loose) {
  const parts = [String(args.query ?? args.cuisine ?? (args.veg_only ? "vegetarian dishes" : "dishes"))];
  if (args.max_price != null) parts.push(`under ${rupees(Number(args.max_price))}`);
  if (args.min_spice != null) parts.push("spicy");
  if (args.max_spice != null) parts.push("mild");
  if (args.max_eta_minutes != null) parts.push(`within ${args.max_eta_minutes} min`);
  const avoid = (args.exclude_allergens as string[] | undefined) ?? [];
  if (avoid.length) parts.push(`no ${avoid.join(" or ").replaceAll("_", " ")}`);
  return parts.join(", ");
}
