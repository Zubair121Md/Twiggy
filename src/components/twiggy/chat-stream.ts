import type { Cart, Preview, Step, User } from "./types";

export type TurnResult = {
  reply: string;
  lead: string;
  cart: Cart;
  preview: Preview | null;
  choices: string[];
  orderId: string | null;
  awaitingConfirmation: boolean;
  user: User | null;
  mode?: "llm" | "planner";
};

export class SignedOutError extends Error {}

/** Sends one message to Genie and reports steps and words as the server streams them. */
export async function streamTurn(message: string, handlers: { onStep: (step: Step) => void; onText: (text: string) => void }): Promise<TurnResult> {
  const response = await fetch("/api/genie/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ message }),
  });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Genie couldn't answer. Try again in a minute.");
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let result: TurnResult | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      const name = event.match(/^event: (.+)$/m)?.[1];
      const data = JSON.parse(event.match(/^data: (.+)$/m)?.[1] ?? "null");
      if (name === "tool") handlers.onStep(data as Step);
      if (name === "token") handlers.onText((data as { text: string }).text);
      if (name === "done") result = data as TurnResult;
      if (name === "error") throw new Error((data as { error: string }).error);
    }
  }
  if (!result) throw new Error("The connection dropped before Genie finished. Check your orders before you try again.");
  return result;
}
