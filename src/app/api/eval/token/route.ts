import { createEvalUser } from "@/lib/auth";

export async function POST(request: Request) {
  let body: { diet?: string; allergens?: string[]; city?: string; budget?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "JSON profile required" }, { status: 400 });
  }
  try {
    const { token } = await createEvalUser(body);
    return Response.json({ token });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create eval user";
    return Response.json({ error: message }, { status: 400 });
  }
}
