import { userFromRequest } from "@/lib/auth";
import { sql } from "@/lib/db";

type Extra = { steps?: unknown[]; lead?: string; preview?: unknown; orderId?: string | null; choices?: string[]; waiting?: boolean };

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const rows = await sql<{ role: "user" | "assistant"; content: string; tool_trace: Extra | unknown[] | string | null }>(
    `select role, content, tool_trace from (
       select * from chat_messages where user_id = $1 order by created_at desc limit 40
     ) recent order by created_at asc`,
    [user.id],
  );
  return Response.json({
    messages: rows.map((row) => {
      const stored = typeof row.tool_trace === "string" ? (JSON.parse(row.tool_trace) as Extra | unknown[]) : row.tool_trace;
      // Older rows stored a plain list of raw calls, which has no readable summary.
      const extra: Extra = stored && !Array.isArray(stored) ? stored : {};
      return {
        role: row.role,
        content: extra.lead ?? row.content,
        steps: extra.steps ?? [],
        preview: extra.preview ?? null,
        orderId: extra.orderId ?? null,
        choices: extra.choices ?? [],
        waiting: extra.waiting ?? false,
      };
    }),
  });
}
