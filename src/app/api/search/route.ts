import { userFromRequest } from "@/lib/auth";
import { searchRestaurants, type SearchFilters } from "@/lib/commerce";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const text = (name: string) => params.get(name) || undefined;
  const number = (name: string) => {
    const value = Number(params.get(name) || NaN);
    return Number.isFinite(value) ? value : undefined;
  };
  const sort = text("sort_by");
  return Response.json(
    await searchRestaurants(user.id, {
      query: text("q"),
      cuisine: text("cuisine"),
      max_price: number("max_price"),
      min_rating: number("min_rating"),
      max_eta_minutes: number("max_eta"),
      min_spice: number("min_spice"),
      max_spice: number("max_spice"),
      exclude_allergens: text("exclude_allergens")?.split(","),
      veg_only: params.get("veg") === "1",
      sort_by: ["rating", "price", "eta", "spice"].includes(sort ?? "") ? (sort as SearchFilters["sort_by"]) : undefined,
      limit: number("limit") ?? 12,
    }),
  );
}
