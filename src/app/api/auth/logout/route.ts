import { clearSessionCookie } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  await clearSessionCookie();
  return Response.json({ ok: true });
}
