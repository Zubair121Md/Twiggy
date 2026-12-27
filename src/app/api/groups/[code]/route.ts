import { userFromRequest } from "@/lib/auth";
import { cancelGroup, groupView, joinGroup, setGroupOpen } from "@/lib/groups";
import { rejectCrossSite } from "@/lib/http";
import { fail } from "../route";

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, context: Context) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    return Response.json(await groupView((await context.params).code, user.id));
  } catch (error) {
    return fail(error);
  }
}

/** Joins the group, or lets the host close, reopen, or cancel it. */
export async function POST(request: Request, context: Context) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { code } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { action?: string };
  try {
    if (!body.action) return Response.json(await joinGroup(code, user.id));
    const group = await groupView(code, user.id);
    if (!group.is_host) return Response.json({ error: "Only the host can do that" }, { status: 403 });
    if (body.action === "cancel") return Response.json(await cancelGroup(user.id));
    if (body.action === "close" || body.action === "reopen") return Response.json(await setGroupOpen(user.id, body.action === "reopen"));
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return fail(error);
  }
}
