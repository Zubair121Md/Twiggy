import { describeStep } from "./agent/describe";

export type ToolTrace = {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  ms: number;
  /** One plain sentence for the chat, such as "Added 2 × Masala Dosa". */
  summary: string;
};

export type ToolCall = (name: string, args?: Record<string, unknown>) => Promise<{ result: unknown; isError: boolean }>;

let rpc = 1;

export async function callMcpTool(
  origin: string,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result: unknown; isError: boolean }> {
  const response = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: rpc++,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const raw = await response.text();
  if (!response.ok) {
    return { result: { error: raw || response.statusText }, isError: true };
  }
  const payload = parseRpc(raw);
  if (payload.error) return { result: payload.error, isError: true };
  const toolResult = payload.result as {
    isError?: boolean;
    structuredContent?: unknown;
    content?: { text?: string }[];
  };
  const structured = toolResult?.structuredContent;
  if (structured) return { result: structured, isError: Boolean(toolResult.isError) };
  const text = toolResult?.content?.[0]?.text;
  if (text) {
    try {
      return { result: JSON.parse(text), isError: Boolean(toolResult.isError) };
    } catch {
      return { result: text, isError: Boolean(toolResult.isError) };
    }
  }
  return { result: toolResult ?? payload, isError: Boolean(toolResult?.isError) };
}

function parseRpc(raw: string): { result?: unknown; error?: unknown } {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as { result?: unknown; error?: unknown };
  const dataLines = trimmed
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  const last = dataLines.at(-1);
  if (!last) return { error: { message: "Empty MCP response" } };
  return JSON.parse(last) as { result?: unknown; error?: unknown };
}

/** Runs tools over MCP, records each one, and reports it as soon as it finishes. */
export function mcpCaller(origin: string, token: string, onStep?: (step: ToolTrace) => void) {
  const trace: ToolTrace[] = [];
  const call: ToolCall = async (name, args = {}) => {
    const started = Date.now();
    const { result, isError } = await callMcpTool(origin, token, name, args);
    const step = { tool: name, args, result, isError, ms: Date.now() - started, summary: describeStep(name, args, result, isError) };
    trace.push(step);
    onStep?.(step);
    return { result, isError };
  };
  return { trace, call };
}

/** The server's own tool definitions, so the model gets the real schemas. */
export async function listMcpTools(origin: string, token: string) {
  const response = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpc++, method: "tools/list", params: {} }),
  });
  const payload = parseRpc(await response.text());
  const tools = (payload.result as { tools?: { name: string; description?: string; inputSchema: unknown }[] } | undefined)?.tools;
  if (!tools) throw new Error("MCP tools/list failed");
  return tools;
}
