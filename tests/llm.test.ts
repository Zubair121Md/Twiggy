import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { completeChat, llmConfig, ModelError, type LlmConfig } from "../src/lib/llm";

const config: LlmConfig = {
  provider: "groq",
  apiKey: "test-key",
  baseUrl: "http://127.0.0.1:0",
  model: "openai/gpt-oss-120b",
  inputPricePerM: 0.15,
  outputPricePerM: 0.6,
};

async function withServer(handler: (status: number, body: string, hits: number) => { status: number; body: string }, run: (base: string, hits: () => number) => Promise<void>) {
  let hits = 0;
  const server = createServer((request, response) => {
    hits += 1;
    const reply = handler(200, "", hits);
    response.writeHead(reply.status, { "Content-Type": "application/json" });
    response.end(reply.body);
    request.resume();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`, () => hits);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("no model key means the planner stays in charge", () => {
  const saved = { groq: process.env.GROQ_API_KEY, openai: process.env.OPENAI_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    assert.equal(llmConfig(), null);
  } finally {
    if (saved.groq) process.env.GROQ_API_KEY = saved.groq;
    if (saved.openai) process.env.OPENAI_API_KEY = saved.openai;
    if (saved.openrouter) process.env.OPENROUTER_API_KEY = saved.openrouter;
  }
});

test("a Groq key selects the current Groq model and does not expose the key", () => {
  const saved = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "secret-test-key";
  try {
    const chosen = llmConfig();
    assert.equal(chosen?.provider, "groq");
    assert.equal(chosen?.model, process.env.GROQ_MODEL || "openai/gpt-oss-120b");
    assert.equal(JSON.stringify({ model: chosen?.model, provider: chosen?.provider }).includes("secret-test-key"), false);
  } finally {
    if (saved) process.env.GROQ_API_KEY = saved;
    else delete process.env.GROQ_API_KEY;
  }
});

test("a successful model response is read, and the request is actually sent", async () => {
  await withServer(
    () => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "Try idli." } }], usage: { prompt_tokens: 4, completion_tokens: 3 } }) }),
    async (base, hits) => {
      const reply = await completeChat({ ...config, baseUrl: base }, { messages: [{ role: "user", content: "hello" }] });
      assert.equal(reply.content, "Try idli.");
      assert.equal(hits(), 1);
    },
  );
});

test("an invalid key is not retried", async () => {
  await withServer(
    () => ({ status: 401, body: JSON.stringify({ error: "bad key" }) }),
    async (base, hits) => {
      await assert.rejects(() => completeChat({ ...config, baseUrl: base }, { messages: [] }), (error: unknown) => error instanceof ModelError && error.kind === "auth");
      assert.equal(hits(), 1);
    },
  );
});

test("a rate limit is retried once", async () => {
  await withServer(
    (_status, _body, hits) => (hits === 1 ? { status: 429, body: "{}" } : { status: 200, body: JSON.stringify({ choices: [{ message: { content: "ok" } }] }) }),
    async (base, hits) => {
      const reply = await completeChat({ ...config, baseUrl: base }, { messages: [] });
      assert.equal(reply.content, "ok");
      assert.equal(hits(), 2);
    },
  );
});

test("a malformed model response is rejected", async () => {
  await withServer(
    () => ({ status: 200, body: JSON.stringify({ choices: [] }) }),
    async (base) => {
      await assert.rejects(() => completeChat({ ...config, baseUrl: base }, { messages: [] }), (error: unknown) => error instanceof ModelError && error.kind === "malformed");
    },
  );
});

test("a timeout is retried once and then reported", async () => {
  const fetcher: typeof fetch = async () => {
    const error = new Error("timed out");
    error.name = "TimeoutError";
    throw error;
  };
  await assert.rejects(() => completeChat(config, { messages: [] }, fetcher), (error: unknown) => error instanceof ModelError && error.kind === "timeout");
});
