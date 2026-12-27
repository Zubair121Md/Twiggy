import { userFromRequest } from "@/lib/auth";
import { addGroupItem, groupMenu, removeGroupItem } from "@/lib/groups";
import { rejectCrossSite } from "@/lib/http";
import { fail } from "../../route";

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, context: Context) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const query = new URL(request.url).searchParams.get("q") ?? "";
  try {
    return Response.json(await groupMenu((await context.params).code, user.id, query));
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request, context: Context) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { dish_id?: string; quantity?: number };
  if (!body.dish_id) return Response.json({ error: "dish_id required" }, { status: 400 });
  try {
    return Response.json(await addGroupItem((await context.params).code, user.id, body.dish_id, body.quantity ?? 1));
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const dishId = new URL(request.url).searchParams.get("dish_id") ?? "";
  try {
    return Response.json(await removeGroupItem((await context.params).code, user.id, dishId));
  } catch (error) {
    return fail(error);
  }
}
