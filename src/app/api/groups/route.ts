import { CommerceError } from "@/lib/commerce";
import { activeGroup, groupView, startGroup } from "@/lib/groups";
import { rejectCrossSite } from "@/lib/http";
import { userFromRequest } from "@/lib/auth";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const group = await activeGroup(user.id);
  return Response.json({ group: group ? await groupView(group.code, user.id) : null });
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    return Response.json(await startGroup(user.id));
  } catch (error) {
    return fail(error);
  }
}

export function fail(error: unknown) {
  const status = error instanceof CommerceError ? error.status : 400;
  return Response.json({ error: error instanceof Error ? error.message : "Something went wrong" }, { status });
}
