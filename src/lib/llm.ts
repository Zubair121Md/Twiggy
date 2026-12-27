export type LlmConfig = {
  provider: "groq" | "openai" | "openrouter";
  apiKey: string;
  baseUrl: string;
  model: string;
  inputPricePerM: number;
  outputPricePerM: number;
};

export type ChatMessage = Record<string, unknown>;

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ModelReply = {
  content: string;
  /** Kept so the next Groq turn can send the model's own reasoning back. Never shown to the diner. */
  reasoning: string;
  toolCalls: ToolCall[];
  promptTokens: number;
  completionTokens: number;
};

export class ModelError extends Error {
  status: number;
  kind: "auth" | "rate_limit" | "timeout" | "malformed" | "http";
  constructor(kind: ModelError["kind"], status: number, message: string) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

/** Groq shut down llama-3.3-70b-versatile on 16 August 2026. gpt-oss-120b is the current tool-calling model. */
export function llmConfig(): LlmConfig | null {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    return {
      provider: "groq",
      apiKey: groqKey,
      baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
      model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
      inputPricePerM: 0.15,
      outputPricePerM: 0.6,
    };
  }
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      inputPricePerM: 0.4,
      outputPricePerM: 1.6,
    };
  }
  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openrouterKey) {
    return {
      provider: "openrouter",
      apiKey: openrouterKey,
      baseUrl: "https://openrouter.ai/api/v1",
      model: process.env.OPENROUTER_MODEL || "openai/gpt-4.1-mini",
      inputPricePerM: 0.4,
      outputPricePerM: 1.6,
    };
  }
  return null;
}

export function estimateCost(config: LlmConfig, promptTokens: number, completionTokens: number) {
  return (promptTokens * config.inputPricePerM + completionTokens * config.outputPricePerM) / 1_000_000;
}

type Fetcher = typeof fetch;

/** One chat completion. Retries once on a timeout, a 429, or a 5xx. Never logs the key or the prompt. */
export async function completeChat(
  config: LlmConfig,
  body: { messages: ChatMessage[]; tools?: unknown[] },
  fetcher: Fetcher = fetch,
): Promise<ModelReply> {
  let last: ModelError | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = Date.now();
    try {
      const response = await fetcher(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(config, body)),
        signal: AbortSignal.timeout(20_000),
      });
      const latency = Date.now() - started;
      if (response.status === 401 || response.status === 403) {
        logCall(config, latency, response.status, "auth");
        throw new ModelError("auth", response.status, "The model provider rejected the API key");
      }
      if (response.status === 429 || response.status >= 500) {
        logCall(config, latency, response.status, response.status === 429 ? "rate_limit" : "http");
        last = new ModelError(response.status === 429 ? "rate_limit" : "http", response.status, `Model request failed with ${response.status}`);
        if (attempt === 0) {
          await wait(retryDelay(response));
          continue;
        }
        throw last;
      }
      if (!response.ok) {
        const detail = await providerDetail(response, config.apiKey);
        logCall(config, latency, response.status, "http", detail);
        throw new ModelError("http", response.status, `Model request failed with ${response.status}`);
      }
      const reply = readReply(await response.json());
      logCall(config, latency, response.status, "ok");
      return reply;
    } catch (error) {
      if (error instanceof ModelError) throw error;
      const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      logCall(config, Date.now() - started, 0, timeout ? "timeout" : "http");
      last = new ModelError(timeout ? "timeout" : "http", 0, timeout ? "The model request timed out" : "The model request failed");
      if (attempt === 0 && timeout) {
        await wait(200);
        continue;
      }
      throw last;
    }
  }
  throw last ?? new ModelError("http", 0, "The model request failed");
}

function requestBody(config: LlmConfig, body: { messages: ChatMessage[]; tools?: unknown[] }) {
  const payload: Record<string, unknown> = {
    model: config.model,
    temperature: 0.2,
    messages: body.messages,
  };
  if (body.tools?.length) {
    payload.tools = body.tools.map(safeTool);
    // gpt-oss on Groq does not support parallel tool calls. The API default is true.
    if (config.provider === "groq") payload.parallel_tool_calls = false;
  }
  return payload;
}

/** MCP schemas carry JSON Schema metadata that Groq rejects. The tool meaning stays the same. */
export function safeTool(tool: unknown) {
  const item = tool as { type?: string; function?: { name?: string; description?: string; parameters?: unknown } };
  const parameters = cleanSchema(item.function?.parameters ?? { type: "object", properties: {} });
  return {
    type: "function",
    function: {
      name: item.function?.name ?? "",
      description: item.function?.description ?? "",
      parameters,
    },
  };
}

const SCHEMA_META = new Set(["$schema", "$id", "$comment", "$anchor", "$vocabulary", "$dynamicAnchor", "$defs", "definitions"]);

function cleanSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanSchema);
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(source)) {
    if (SCHEMA_META.has(key)) continue;
    cleaned[key] = cleanSchema(child);
  }
  if (cleaned.type === "object" && cleaned.properties == null) cleaned.properties = {};
  return cleaned;
}

function readReply(body: unknown): ModelReply {
  const parsed = body as {
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    choices?: {
      message?: {
        content?: unknown;
        reasoning?: unknown;
        tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[];
      };
    }[];
  };
  const message = parsed?.choices?.[0]?.message;
  if (!message) throw new ModelError("malformed", 200, "The model response had no message");
  const toolCalls = (message.tool_calls ?? [])
    .filter((call) => call.id && call.function?.name)
    .map((call) => ({
      id: call.id!,
      type: "function" as const,
      function: { name: call.function!.name!, arguments: argumentText(call.function?.arguments) },
    }));
  return {
    content: contentText(message.content),
    reasoning: typeof message.reasoning === "string" ? message.reasoning : "",
    toolCalls,
    promptTokens: parsed.usage?.prompt_tokens ?? 0,
    completionTokens: parsed.usage?.completion_tokens ?? 0,
  };
}

function contentText(content: unknown) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

function argumentText(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return "{}";
}

async function providerDetail(response: Response, apiKey: string) {
  const text = await response.text().catch(() => "");
  let message = text;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string };
    message = typeof parsed.error === "string" ? parsed.error : (parsed.error?.message ?? text);
  } catch {
    // Keep the raw body only long enough to trim it for the log.
  }
  return message.replaceAll(apiKey, "[redacted]").replace(/\s+/g, " ").trim().slice(0, 180);
}

function retryDelay(response: Response) {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header, 2) * 1000;
  return 300;
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logCall(config: LlmConfig, latencyMs: number, status: number, outcome: string, detail?: string) {
  console.info(JSON.stringify({ provider: config.provider, model: config.model, latency_ms: latencyMs, status, outcome, ...(detail ? { detail } : {}) }));
}
