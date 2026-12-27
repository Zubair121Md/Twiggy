export type LlmConfig = {
  provider: "groq" | "openai" | "openrouter";
  apiKey: string;
  baseUrl: string;
  model: string;
  inputPricePerM: number;
  outputPricePerM: number;
};

export type ChatMessage = Record<string, unknown>;

export type ModelReply = {
  content: string;
  toolCalls: { id: string; function: { name: string; arguments: string } }[];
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
  if (process.env.GROQ_API_KEY) {
    return {
      provider: "groq",
      apiKey: process.env.GROQ_API_KEY,
      baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
      model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
      inputPricePerM: 0.15,
      outputPricePerM: 0.6,
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      inputPricePerM: 0.4,
      outputPricePerM: 1.6,
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
      provider: "openrouter",
      apiKey: process.env.OPENROUTER_API_KEY,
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
        body: JSON.stringify({ model: config.model, temperature: 0.2, messages: body.messages, tools: body.tools }),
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
        logCall(config, latency, response.status, "http");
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

function readReply(body: unknown): ModelReply {
  const parsed = body as {
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    choices?: { message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[];
  };
  const message = parsed?.choices?.[0]?.message;
  if (!message) throw new ModelError("malformed", 200, "The model response had no message");
  const toolCalls = (message.tool_calls ?? [])
    .filter((call) => call.id && call.function?.name)
    .map((call) => ({ id: call.id!, function: { name: call.function!.name!, arguments: call.function?.arguments ?? "{}" } }));
  return {
    content: message.content?.trim() ?? "",
    toolCalls,
    promptTokens: parsed.usage?.prompt_tokens ?? 0,
    completionTokens: parsed.usage?.completion_tokens ?? 0,
  };
}

function retryDelay(response: Response) {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header, 2) * 1000;
  return 300;
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logCall(config: LlmConfig, latencyMs: number, status: number, outcome: string) {
  console.info(JSON.stringify({ provider: config.provider, model: config.model, latency_ms: latencyMs, status, outcome }));
}
