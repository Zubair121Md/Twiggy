import { issueSession, login, setSessionCookie } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const body = (await request.json()) as { email?: string; password?: string };
  try {
    const user = await login(body.email ?? "", body.password ?? "");
    const token = await issueSession(user.id, "web");
    await setSessionCookie(token);
    return Response.json({ user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Login failed";
    return Response.json({ error: message }, { status: 401 });
  }
}
