import { userFromRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let last = "";
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      try {
        for (let i = 0; i < 90; i++) {
          if (request.signal.aborted) break;
          const order = await trackOrder(user.id, id);
          const stamp = `${order.status}:${order.order_id}`;
          if (stamp !== last) {
            last = stamp;
            send(order);
          }
          if (order.status === "DELIVERED" || order.status === "CANCELLED") break;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      } catch (error) {
        send({ error: error instanceof Error ? error.message : "Tracking failed" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
