import { sql } from "@/lib/db";

export async function GET() {
  const rows = await sql<{ n: string }>("select count(*)::text as n from restaurants");
  return Response.json({ ok: true, restaurants: Number(rows[0]?.n ?? 0) });
}
