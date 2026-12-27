import { getUserById, issueSession, userFromRequest } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";
import { llmConfig } from "@/lib/llm";
import { isAffirmative, isNegative, parseRequest } from "@/lib/agent/parse";
import { runLlmAgent } from "@/lib/agent/llm-agent";
import { runPlanner, type AgentInput, type AgentTurn } from "@/lib/agent/planner";
import { saveMessage } from "@/lib/agent/state";

export const maxDuration = 60;

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { message?: unknown };
  const text = typeof body.message === "string" ? body.message.trim().slice(0, 500) : "";
  if (!text) return Response.json({ error: "Message required" }, { status: 400 });

  const started = Date.now();
  await saveMessage(user.id, "user", text);
  const input: AgentInput = { origin: new URL(request.url).origin, token: await issueSession(user.id, "mcp", 1), user, text };

  const finish = async ({ turn, mode, cost }: Awaited<ReturnType<typeof run>>) => {
    const steps = turn.trace.map(({ tool, summary, isError, ms }) => ({ tool, summary, isError, ms }));
    await saveMessage(user.id, "assistant", turn.reply, {
      steps,
      lead: turn.lead,
      preview: turn.preview,
      orderId: turn.orderId,
      choices: turn.choices ?? [],
      waiting: turn.awaitingConfirmation,
    });
    return {
      reply: turn.reply,
      lead: turn.lead,
      cart: turn.cart,
      preview: turn.preview,
      choices: turn.choices ?? [],
      orderId: turn.orderId,
      askedQuestion: turn.askedQuestion,
      awaitingConfirmation: turn.awaitingConfirmation,
      user: await getUserById(user.id),
      mode,
      cost,
      latency_ms: Date.now() - started,
    };
  };

  if (!(request.headers.get("accept") ?? "").includes("text/event-stream")) {
    const outcome = await run(input);
    return Response.json({ ...(await finish(outcome)), trace: outcome.turn.trace });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // The diner closed the page. The turn still finishes and is saved.
        }
      };
      try {
        const outcome = await run({
          ...input,
          onStep: ({ tool, summary, isError, ms }) => send("tool", { tool, summary, isError, ms }),
        });
        for (const piece of outcome.turn.lead.split(/(?<=\s)/)) send("token", { text: piece });
        send("done", await finish(outcome));
      } catch (error) {
        console.error("Genie turn failed", error);
        send("error", { error: "Genie hit a problem. Check your orders before you try again." });
      }
      try {
        controller.close();
      } catch {
        // Already closed by the client.
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" },
  });
}

async function run(input: AgentInput): Promise<{ mode: "llm" | "planner"; turn: AgentTurn; cost: number }> {
  const config = process.env.GENIE_PLANNER === "1" ? null : llmConfig();
  const action = parseRequest(input.text).action;
  // Group links and weather picks are built in code. The model has no tool for either.
  if (config && action !== "group" && action !== "suggest") {
    try {
      const turn = await runLlmAgent(input, config);
      // A yes or no is answered by the planner, even when a model is configured.
      const rules = isAffirmative(input.text) || isNegative(input.text);
      return { mode: rules ? "planner" : "llm", turn, cost: turn.cost };
    } catch (error) {
      const kind = error instanceof Error ? error.message : "The model request failed";
      const status = error && typeof error === "object" && "status" in error ? error.status : 0;
      console.error("Model turn failed, using the planner", kind, status);
      const turn = await runPlanner(input);
      turn.lead = `The model was unavailable, so this reply used the built-in rules. ${turn.lead}`;
      turn.reply = `The model was unavailable, so this reply used the built-in rules. ${turn.reply}`;
      return { mode: "planner", turn, cost: 0 };
    }
  }
  return { mode: "planner", turn: await runPlanner(input), cost: 0 };
}
