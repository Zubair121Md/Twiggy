import { issueSession, userFromRequest } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";
import { llmConfig } from "@/lib/llm";
import { runLlmAgent } from "@/lib/agent/llm-agent";
import { runPlanner } from "@/lib/agent/planner";
import { saveMessage } from "@/lib/agent/state";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const body = (await request.json()) as { message?: string };
  const text = body.message?.trim() ?? "";
  if (!text) return Response.json({ error: "Message required" }, { status: 400 });

  const origin = new URL(request.url).origin;
  const token = await issueSession(user.id, "mcp", 1);
  const started = Date.now();
  await saveMessage(user.id, "user", text);

  const wantsStream = (request.headers.get("accept") ?? "").includes("text/event-stream");
  const useLlm = Boolean(llmConfig()) && process.env.GENIE_PLANNER !== "1";

  const run = async () => {
    if (useLlm) {
      try {
        return { mode: "llm" as const, turn: await runLlmAgent({ origin, token, user, text }) };
      } catch {
        return { mode: "planner" as const, turn: await runPlanner({ origin, token, user, text }) };
      }
    }
    return { mode: "planner" as const, turn: await runPlanner({ origin, token, user, text }) };
  };

  if (!wantsStream) {
    const { mode, turn } = await run();
    await saveMessage(user.id, "assistant", turn.reply, turn.trace);
    return Response.json({
      reply: turn.reply,
      trace: turn.trace,
      cart: turn.cart,
      orderId: turn.orderId,
      askedQuestion: turn.askedQuestion,
      awaitingConfirmation: turn.awaitingConfirmation,
      mode,
      latency_ms: Date.now() - started,
      cost: "cost" in turn ? turn.cost : 0,
    });
  }

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        send("status", { mode: useLlm ? "llm" : "planner" });
        const { mode, turn } = await run();
        for (const item of turn.trace) send("tool", item);
        const words = turn.reply.split(/(\s+)/);
        let built = "";
        for (const word of words) {
          built += word;
          send("token", { text: word });
        }
        await saveMessage(user.id, "assistant", turn.reply, turn.trace);
        send("done", {
          reply: built,
          cart: turn.cart,
          orderId: turn.orderId,
          askedQuestion: turn.askedQuestion,
          awaitingConfirmation: turn.awaitingConfirmation,
          mode,
          latency_ms: Date.now() - started,
        });
      } catch (error) {
        send("error", { error: error instanceof Error ? error.message : "Genie failed" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
