/**
 * OpenAI-compatible LLM providers used by the graph.
 *  - Cloudflare Workers AI: answers that need no live data.
 *  - NVIDIA API (build.nvidia.com): routing classifier, web-search answers (grounded on Exa
 *    results) and conversation-history summaries.
 * Env is read lazily (first use), so the Spacefast worker can inject bindings per request.
 */

import { ChatOpenAI } from "@langchain/openai";

const DEFAULT_CLOUDFLARE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

type NvidiaPurpose = "classify" | "answer" | "summary";

// Output budget per NVIDIA use: a routing JSON is tiny, answers carry A2UI JSON.
const NVIDIA_MAX_TOKENS: Record<NvidiaPurpose, number> = { classify: 300, answer: 4096, summary: 1024 };

let cloudflareClient: ChatOpenAI | null = null;
const nvidiaClients = new Map<NvidiaPurpose, ChatOpenAI>();

/**
 * Returns a required env var or throws a clear configuration error.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Workers AI chat model. Workers AI defaults max_tokens to 256, far too small for A2UI JSON,
 * so it is always set explicitly (CLOUDFLARE_MAX_TOKENS, default 4096).
 */
export function getCloudflareClient(): ChatOpenAI {
  if (!cloudflareClient) {
    const baseURL =
      process.env.CLOUDFLARE_BASE_URL ||
      `https://api.cloudflare.com/client/v4/accounts/${requireEnv("CLOUDFLARE_ACCOUNT_ID")}/ai/v1`;
    cloudflareClient = new ChatOpenAI({
      model: process.env.CLOUDFLARE_MODEL || DEFAULT_CLOUDFLARE_MODEL,
      apiKey: requireEnv("CLOUDFLARE_API_TOKEN"),
      configuration: { baseURL },
      maxTokens: Number(process.env.CLOUDFLARE_MAX_TOKENS || 4096),
      temperature: 0.4,
      maxRetries: 1,
    });
  }
  return cloudflareClient;
}

/**
 * NVIDIA-hosted chat model, one cached client per purpose (token budget / temperature).
 * Nemotron models reason by default and would spend the whole token budget on hidden
 * reasoning (empty content), so thinking is disabled via chat_template_kwargs.
 */
export function getNvidiaClient(purpose: NvidiaPurpose = "classify"): ChatOpenAI {
  let client = nvidiaClients.get(purpose);
  if (!client) {
    client = new ChatOpenAI({
      model: process.env.NVIDIA_MODEL || DEFAULT_NVIDIA_MODEL,
      apiKey: requireEnv("NVIDIA_API_KEY"),
      configuration: { baseURL: process.env.NVIDIA_BASE_URL || DEFAULT_NVIDIA_BASE_URL },
      maxTokens: NVIDIA_MAX_TOKENS[purpose],
      temperature: purpose === "answer" ? 0.3 : 0,
      maxRetries: 1,
      modelKwargs: { chat_template_kwargs: { enable_thinking: false } },
    });
    nvidiaClients.set(purpose, client);
  }
  return client;
}

/**
 * Extracts {"needs_search": boolean, "query": string, "reason": string} from a model reply,
 * tolerating code fences and surrounding prose. Defaults to no search.
 */
export function parseClassification(text: string): { needsSearch: boolean; query?: string; reason?: string } {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return { needsSearch: false };
  try {
    const parsed = JSON.parse(match[0]);
    return {
      needsSearch: parsed.needs_search === true || parsed.needs_search === "true",
      query: typeof parsed.query === "string" && parsed.query.trim() ? parsed.query.trim() : undefined,
      reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
    };
  } catch {
    return { needsSearch: /"needs_search"\s*:\s*true/.test(match[0]) };
  }
}
