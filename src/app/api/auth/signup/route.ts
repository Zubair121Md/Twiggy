import { createUser, issueSession, setSessionCookie } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const body = (await request.json()) as {
    email?: string;
    password?: string;
    name?: string;
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    addressLine?: string;
  };
  try {
    if (!body.addressLine?.trim()) {
      return Response.json({ error: "Add a delivery address" }, { status: 400 });
    }
    const user = await createUser({
      email: body.email ?? "",
      password: body.password ?? "",
      name: body.name ?? "",
      diet: body.diet ?? "veg",
      allergens: body.allergens ?? [],
      city: body.city ?? "Bengaluru",
      budget: body.budget,
      addressLine: body.addressLine,
    });
    if (!user) throw new Error("Could not create account");
    const token = await issueSession(user.id, "web");
    await issueSession(user.id, "mcp");
    await setSessionCookie(token);
    return Response.json({ user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Signup failed";
    return Response.json({ error: message }, { status: 400 });
  }
}
