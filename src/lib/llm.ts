export type LlmConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  inputPricePerM: number;
  outputPricePerM: number;
};

export function llmConfig(): LlmConfig | null {
  if (process.env.GROQ_API_KEY) {
    return {
      apiKey: process.env.GROQ_API_KEY,
      baseUrl: "https://api.groq.com/openai/v1",
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
      inputPricePerM: 0.59,
      outputPricePerM: 0.79,
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      inputPricePerM: 0.4,
      outputPricePerM: 1.6,
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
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
