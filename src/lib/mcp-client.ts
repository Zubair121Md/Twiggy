import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { userFromToken } from "./auth";
import { createTwiggyMcpServer } from "./mcp-server";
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


/**
 * Genie uses the same MCP server that outside clients reach at /mcp, connected inside the
 * process. Calling the public URL from the server itself breaks on hosts that put a login
 * wall in front of the site, such as Vercel Deployment Protection.
 */
async function connect(token: string) {
  const user = await userFromToken(token);
  if (!user) return null;
  const server = createTwiggyMcpServer(user.id);
  const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverEnd), client.connect(clientEnd)]);
  const close = async () => {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  };
  return { client, close };
}

export async function callMcpTool(
  _origin: string,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result: unknown; isError: boolean }> {
  const link = await connect(token);
  if (!link) return { result: { error: "Sign in required" }, isError: true };
  try {
    const outcome = (await link.client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      structuredContent?: unknown;
      content?: { text?: string }[];
    };
    const isError = Boolean(outcome.isError);
    if (!isError && outcome.structuredContent) return { result: outcome.structuredContent, isError };
    const text = outcome.content?.[0]?.text;
    if (!text) return { result: outcome, isError };
    try {
      return { result: JSON.parse(text), isError };
    } catch {
      return { result: text, isError };
    }
  } catch (error) {
    return { result: { error: error instanceof Error ? error.message : "Tool call failed" }, isError: true };
  } finally {
    await link.close();
  }
}

/** The server's own tool definitions, so the model gets the real schemas. */
export async function listMcpTools(_origin: string, token: string) {
  const link = await connect(token);
  if (!link) throw new Error("MCP tools/list failed");
  try {
    return (await link.client.listTools()).tools;
  } finally {
    await link.close();
  }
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
