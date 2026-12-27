import { userFromRequest } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const rows = await sql<{ role: "user" | "assistant"; content: string; tool_trace: unknown }>(
    "select role, content, tool_trace from chat_messages where user_id = $1 order by created_at asc limit 40",
    [user.id],
  );
  return Response.json({
    messages: rows.map((row) => ({
      role: row.role,
      content: row.content,
      trace: typeof row.tool_trace === "string" ? JSON.parse(row.tool_trace) : row.tool_trace,
    })),
  });
}
