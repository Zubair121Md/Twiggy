import { userFromRequest } from "@/lib/auth";
import { CommerceError, listOrders, trackOrder } from "@/lib/commerce";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const url = new URL(request.url);
  const orderId = url.searchParams.get("id");
  try {
    if (orderId) return Response.json(await trackOrder(user.id, orderId));
    return Response.json({ orders: await listOrders(user.id) });
  } catch (error) {
    const status = error instanceof CommerceError ? error.status : 400;
    const message = error instanceof Error ? error.message : "Could not load orders";
    return Response.json({ error: message }, { status });
  }
}
