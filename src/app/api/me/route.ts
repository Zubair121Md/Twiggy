import { issueSession, updateProfile, userFromRequest } from "@/lib/auth";
import { dropUnsafeCart } from "@/lib/commerce";
import { rejectCrossSite } from "@/lib/http";
import { sql } from "@/lib/db";
import { hashToken } from "@/lib/auth";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  return Response.json({ user });
}

export async function PATCH(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const body = (await request.json()) as {
    name?: string;
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    addressLine?: string;
  };
  try {
    const updated = await updateProfile(user.id, body);
    const removed = updated ? await dropUnsafeCart(updated) : [];
    return Response.json({ user: updated, removed });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update profile";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const token = await issueSession(user.id, "mcp");
  await sql("delete from sessions where user_id = $1 and kind = 'mcp' and token_hash <> $2", [
    user.id,
    hashToken(token),
  ]);
  return Response.json({ token, mcp_url: "/mcp" });
}
