import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export const base = process.env.TWIGGY_URL ?? "http://127.0.0.1:43147";

export type Profile = { diet?: string; allergens?: string[]; city?: string; budget?: number };

export type Line = { dish_id: string; name: string; quantity: number; allergens: string[]; veg_type: string };

export type Turn = {
  reply: string;
  trace: { tool: string; args: Record<string, unknown>; isError: boolean; summary: string }[];
  cart: { items: (Line & { line_total: number })[]; subtotal: number; restaurant: { name: string } | null };
  orderId: string | null;
  askedQuestion: boolean;
  awaitingConfirmation: boolean;
  user: { allergens: string[] };
  mode: string;
  latency_ms: number;
  cost: number;
};

export async function newDiner(profile: Profile): Promise<string> {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500, ...profile }),
  });
  if (!response.ok) throw new Error(`token failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { token: string }).token;
}

export async function chat(token: string, message: string): Promise<Turn> {
  const response = await fetch(`${base}/api/genie/chat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!response.ok) throw new Error(`chat failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as Turn;
}

export async function editProfile(token: string, patch: Record<string, unknown>) {
  const response = await fetch(`${base}/api/me`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`profile failed: ${response.status} ${await response.text()}`);
}

export type OrderBody = { order_id: string; status: string; total: number; address_line: string; items: Line[] };

export async function orders(token: string): Promise<OrderBody[]> {
  const response = await fetch(`${base}/api/orders`, { headers: { Authorization: `Bearer ${token}` } });
  return ((await response.json()) as { orders: OrderBody[] }).orders;
}

/** The official MCP client. It checks every result against the tool's output schema and throws on a mismatch. */
export async function mcpClient(token: string) {
  const client = new Client({ name: "twiggy-tests", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  // The client only checks output schemas for tools it has listed.
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: Boolean(result.isError), data: JSON.parse(result.content[0].text) };
  };
  return { client, call };
}
