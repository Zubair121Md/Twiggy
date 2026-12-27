import { userFromRequest } from "@/lib/auth";
import { searchDishes, searchRestaurants } from "@/lib/commerce";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") ?? "restaurants";
  if (kind === "dishes") {
    return Response.json(
      await searchDishes(user.id, {
        query: url.searchParams.get("q") ?? undefined,
        cuisine: url.searchParams.get("cuisine") ?? undefined,
        max_price: num(url.searchParams.get("max_price")),
        max_eta_minutes: num(url.searchParams.get("max_eta")),
        min_spice: num(url.searchParams.get("min_spice")),
        max_spice: num(url.searchParams.get("max_spice")),
        limit: num(url.searchParams.get("limit")) ?? 12,
      }),
    );
  }
  return Response.json(
    await searchRestaurants(user.id, {
      query: url.searchParams.get("q") ?? undefined,
      cuisine: url.searchParams.get("cuisine") ?? undefined,
      max_price: num(url.searchParams.get("max_price")),
      min_rating: num(url.searchParams.get("min_rating")),
      max_eta_minutes: num(url.searchParams.get("max_eta")),
      veg_only: url.searchParams.get("veg") === "1",
      limit: num(url.searchParams.get("limit")) ?? 12,
    }),
  );
}

function num(value: string | null) {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}
