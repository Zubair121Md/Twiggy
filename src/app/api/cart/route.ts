import { userFromRequest } from "@/lib/auth";
import { CommerceError, addToCart, clearCart, setCartQuantity, viewCart } from "@/lib/commerce";
import { rejectCrossSite } from "@/lib/http";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  return Response.json(await viewCart(user.id));
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const body = (await request.json()) as { dish_id?: string; quantity?: number; set?: boolean };
  try {
    if (!body.dish_id) return Response.json({ error: "dish_id required" }, { status: 400 });
    const cart = body.set
      ? await setCartQuantity(user.id, body.dish_id, body.quantity ?? 1)
      : await addToCart(user.id, body.dish_id, body.quantity ?? 1);
    return Response.json(cart);
  } catch (error) {
    const status = error instanceof CommerceError ? error.status : 400;
    const message = error instanceof Error ? error.message : "Could not update cart";
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  return Response.json(await clearCart(user.id));
}
