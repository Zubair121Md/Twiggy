import { sql } from "@/lib/db";
import { llmConfig } from "@/lib/llm";

export async function GET() {
  const rows = await sql<{ n: string }>("select count(*)::text as n from restaurants");
  const config = process.env.GENIE_PLANNER === "1" ? null : llmConfig();
  return Response.json({
    ok: true,
    restaurants: Number(rows[0]?.n ?? 0),
    // A key being present means the next chat may call the model. It does not prove a call succeeded.
    genie: config ? "model" : "rules",
    model: config?.model ?? null,
  });
}
