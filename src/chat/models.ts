/** AI models a visitor can choose. Prices are dollars per million tokens, read from OpenRouter on 2026-12-20. */
export const MODELS = [
  { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", maker: "Anthropic", input: 0.1, output: 0.5 },
  { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", maker: "DeepSeek", input: 0.05, output: 0.48 },
  { id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra", maker: "OpenAI", input: 1, output: 5 },
  { id: "google/gemini-4-hydrogen", name: "Gemini 4 Hydrogen", maker: "Google", input: 1.5, output: 7.5 },
  { id: "x-ai/grok-4.7", name: "Grok 4.7", maker: "xAI", input: 2, output: 6 },
] as const;
/** Stronger and dearer AIs, for people who show that they hold $ORS. Each needs a provider that keeps no data; Opus 5.6 had none. Prices read from OpenRouter on 2026-12-23. */
export const HOLDER_MODELS = [
  { id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", maker: "Anthropic", input: 4, output: 20 },
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", maker: "OpenAI", input: 2, output: 10 },
  { id: "google/gemini-4-neon", name: "Gemini 4 Neon", maker: "Google", input: 3, output: 15 },
] as const;
/** An open model on a GPU we rent. It costs time, not tokens, so the service that starts it keeps the budget. */
export const PRIVATE = { id: "orsako/private", name: "Private AI", maker: "Qwen 3.8, GPU we rent" } as const;
export type Model = (typeof MODELS | typeof HOLDER_MODELS)[number];
