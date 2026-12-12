/**
 * This is the main entry point for the agent.
 * It defines the workflow graph, state, tools, nodes and edges.
 *
 * Flow: appData -> nvidiaClassify -> (cloudflareChat | nvidiaSearchAnswer [Exa search + NVIDIA])
 * Answers use the full conversation history (summarized when long, see answer-agent.ts).
 */

import { RunnableConfig } from "@langchain/core/runnables";
import { AIMessage } from "@langchain/core/messages";
import { MemorySaver, StateGraph } from "@langchain/langgraph";
import { CopilotKitStateAnnotation } from "@copilotkit/sdk-js/langchain";
import { copilotKitCustomizeConfig, copilotKitEmitMessage } from "@copilotkit/sdk-js/langchain";
import { Annotation } from "@langchain/langgraph";
import { getCloudflareClient, getNvidiaClient, parseClassification } from "./llm-providers";
import { A2uiSchemaManager, parseResponseToParts } from "./a2ui/schema-manager";
import { getCatalogConfig } from "./a2ui/catalog-source";
import { convertToLegacyFormat } from "./a2ui/component-converter";
import { contentText, lastUserText, recentTranscript, toConversation } from "./conversation";
import { formatResultsForPrompt, searchWeb, type WebResult } from "./web-search";
import { runAnswerAgent, willSummarize } from "./agent-answer";

const LLM_TIMEOUT = Number(process.env.LLM_TIMEOUT || 90000);         // answer generation (incl. summarization)
const NVIDIA_TIMEOUT = Number(process.env.NVIDIA_TIMEOUT || process.env.GROQ_TIMEOUT || 45000); // routing classifier
const SEARCH_TIMEOUT = Number(process.env.EXA_TIMEOUT || 20000);      // Exa web search

// Initialize A2UI v0.9 Schema Manager
const a2uiSchemaManager = new A2uiSchemaManager("0.9", [getCatalogConfig()]);

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${operation} timed out after ${timeoutMs}ms`)), timeoutMs)
    ),
  ]);
}

function normalizeChartNumericValue(value: any): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return 0;

  const raw = value.trim().toLowerCase();
  if (!raw) return 0;

  const unitMatch = raw.match(/^(-?[\d,.]+)\s*([kmbt%])?$/i);
  if (unitMatch) {
    const n = parseFloat(unitMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) return 0;
    const u = unitMatch[2];
    if (u === "k") return n * 1e3;
    if (u === "m") return n * 1e6;
    if (u === "b") return n * 1e9;
    if (u === "t") return n * 1e12;
    return n;
  }

  const cleaned = raw.replace(/[^\d.-]/g, "");
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeChartComponents(components: any[]): any[] {
  if (!Array.isArray(components)) return components;

  return components.map((component) => {
    if (!component || typeof component !== "object") return component;
    const componentName = Object.keys(component)[0];
    if (componentName !== "Chart") return component;

    const chart = component.Chart || {};
    const data = Array.isArray(chart.data) ? chart.data : [];
    const normalizedData = data.map((point: any) => ({
      ...point,
      value: normalizeChartNumericValue(point?.value),
    }));

    return {
      ...component,
      Chart: {
        ...chart,
        data: normalizedData,
      },
    };
  });
}

/**
 * Component and chart guidance shared by both answer prompts.
 */
const A2UI_GUIDE =
  "CHART RULES: When the user asks for a chart/graph/plot/visualization/trend, use the Chart component and pick the right `type`: " +
  "'bar' for comparing discrete categories; 'line' for trends over time; 'area' (alias 'worm') for stock prices / financial time series; " +
  "'pie' for parts of a whole (2-6 segments); 'donut' for a pie with a meaningful total. " +
  "Chart.data points are {label, value}; value MUST be a pure number (no units, symbols, commas or text). Convert values before output. " +
  "COMPONENT SELECTION: Stat for KPIs / metrics (include trend up/down/flat when comparing); Timeline for histories / milestones; " +
  "Callout (variant: info|success|warning|error|quote) for tips, warnings, key insights or quotes; Steps for tutorials / processes; " +
  "Badges for tags / categories / keywords. Pick the most visually appropriate component instead of plain Result text whenever the data fits. " +
  "CONVERSATION: You see the whole conversation. Resolve follow-up questions (\"what about...\", \"make it a chart\", pronouns) using earlier turns.";

/**
 * Config for internal LLM calls: CopilotKit must not stream their raw tokens (routing JSON,
 * A2UI JSON) into the chat. Only the rendered answer message and status updates are shown.
 */
function silent(config: RunnableConfig): RunnableConfig {
  return copilotKitCustomizeConfig(config, { emitMessages: false, emitToolCalls: false });
}

/**
 * Today's date for prompts, so "today"/"latest" questions are anchored correctly.
 */
function todayLine(): string {
  return `Today's date is ${new Date().toISOString().slice(0, 10)}.`;
}

/**
 * Parses an A2UI JSON reply and renders it in the UI tag format, prefixed by the status log.
 */
function renderAnswer(responseText: string, logs: string[], extraComponents: any[] = []): string {
  const catalog = a2uiSchemaManager.getSelectedCatalog();
  const components = [...normalizeChartComponents(parseResponseToParts(responseText, catalog)), ...extraComponents];
  const text = convertToLegacyFormat(components);
  return logs.length > 0 ? `<status>\n${logs.join("\n")}\n</status>\n\n${text}` : text;
}

/**
 * Error reply in the UI tag format.
 */
function errorAnswer(prefix: string, error: unknown): AIMessage {
  const errorMsg = error instanceof Error ? error.message : "Unknown error";
  return new AIMessage(`<section>Error</section><a2-result>${prefix}: ${errorMsg}. Please try again.</a2-result>`);
}

// ─── A2UI v0.9 System ──────────────────────────────────────────────
// Component selection is handled automatically by the LLM via the catalog

// 1. Define our agent state
const AgentStateAnnotation = Annotation.Root({
  ...CopilotKitStateAnnotation.spec,
  proverbs: Annotation<string[]>,
  needsSearch: Annotation<boolean>({
    value: (left, right) => (typeof right === "boolean" ? right : left),
    default: () => false,
  }),
  searchQuery: Annotation<string>({
    value: (_left, right) => right,
    default: () => "",
  }),
  searchResults: Annotation<WebResult[]>({
    value: (_left, right) => right,
    default: () => [],
  }),
  appEvent: Annotation<string>(),
  logs: Annotation<string[]>({
    value: (left, right) => right,
    default: () => [],
  }),
});

// 2. Define the type for our agent state
export type AgentState = typeof AgentStateAnnotation.State;

/**
 * Runs the answer agent over the full history. When the summarization middleware will condense
 * older turns, a live "Summarizing…" status is shown first and the result is added to the log.
 */
async function answerWithHistory(
  model: Parameters<typeof runAnswerAgent>[0],
  systemPrompt: string,
  state: typeof AgentStateAnnotation.State,
  config: RunnableConfig,
  logs: string[],
  label: string,
): Promise<{ text: string; logs: string[] }> {
  const history = toConversation(state.messages as any);
  const nextLogs = [...logs];
  if (await willSummarize(history)) {
    const summarizing = `Summarizing earlier conversation (${history.length} messages)`;
    await copilotKitEmitMessage(config, `<status>${summarizing}</status>`);
    nextLogs.push(summarizing);
  }
  const result = await withTimeout(runAnswerAgent(model, systemPrompt, history, silent(config)), LLM_TIMEOUT, label);
  if (result.summarizedMessages > 0) {
    const done = `Summarized ${result.summarizedMessages} earlier message${result.summarizedMessages === 1 ? "" : "s"} to keep context compact`;
    await copilotKitEmitMessage(config, `<status>${done}</status>`);
    nextLogs.push(done);
  }
  return { text: result.text, logs: nextLogs };
}

/**
 * Answers questions that need no live data with Cloudflare Workers AI, using the full
 * conversation history, and converts the A2UI JSON reply into the UI tag format.
 */
const cloudflareChat = async (
  state: typeof AgentStateAnnotation.State,
  _config: RunnableConfig,
): Promise<typeof AgentStateAnnotation.Update> => {
  try {
    const systemPrompt = a2uiSchemaManager.generateSystemPrompt(
      `You are a helpful assistant that answers the user's questions to the best of your knowledge. ${todayLine()} ${A2UI_GUIDE}`
    );
    const answer = await answerWithHistory(getCloudflareClient(), systemPrompt, state, _config, state.logs || [], "Cloudflare Workers AI call");
    return { messages: [new AIMessage(renderAnswer(answer.text, answer.logs))] };
  } catch (error) {
    console.error("Cloudflare chat error:", error instanceof Error ? error.message : error);
    return { messages: [errorAnswer("Unable to process request", error)] };
  }
};

/**
 * Searches the web with Exa for the classifier's standalone query, streaming status steps.
 * A failed search returns no results (the answer then says so) instead of failing the turn.
 */
async function runWebSearch(query: string, config: RunnableConfig): Promise<{ results: WebResult[]; logs: string[] }> {
  const searching = `Searching the web: ${query}`;
  await copilotKitEmitMessage(config, `<status>${searching}</status>`);
  try {
    const results = await withTimeout(searchWeb(query), SEARCH_TIMEOUT, "Exa web search");
    const found = `Found ${results.length} web source${results.length === 1 ? "" : "s"}`;
    await copilotKitEmitMessage(config, `<status>${found}</status>`);
    return { results, logs: [searching, found] };
  } catch (error) {
    const failed = `Web search unavailable (${error instanceof Error ? error.message : "error"})`;
    console.error("Exa search error:", failed);
    await copilotKitEmitMessage(config, `<status>${failed}</status>`);
    return { results: [], logs: [searching, failed] };
  }
}

function formatSourcesTag(results: WebResult[]): string {
  if (!results.length) return "";
  const payload = results.map((r, i) => ({
    index: i + 1,
    title: r.title,
    url: r.url,
    publishedDate: r.publishedDate,
  }));
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return `\n\n<a2-sources>${safeJson}</a2-sources>`;
}

/**
 * Answers live-data questions: Exa web search, then the NVIDIA model grounded on those results
 * and the full conversation history; appends the sources as structured cards.
 */
const nvidiaSearchAnswer = async (
  state: typeof AgentStateAnnotation.State,
  _config: RunnableConfig,
): Promise<typeof AgentStateAnnotation.Update> => {
  try {
    const query = state.searchQuery || lastUserText(state.messages as any);
    const search = await runWebSearch(query, _config);
    const results = search.results;
    const logs = [...(state.logs || []), ...search.logs];
    const systemPrompt = a2uiSchemaManager.generateSystemPrompt(
      `You are an assistant with live web search. ${todayLine()} Answer the user's latest question using the WEB RESULTS below as the ` +
        "source of truth for anything current; prefer the most recent information and cite sources inline as [n]. " +
        "If the results do not contain the answer, say so briefly and give your best general knowledge, clearly marked. " +
        "Only use image or video URLs that appear in the results (videos as https://www.youtube.com/embed/VIDEO_ID). " +
        `${A2UI_GUIDE}\n\nWEB RESULTS (query: "${query}"):\n${formatResultsForPrompt(results)}`
    );
    const answer = await answerWithHistory(getNvidiaClient("answer"), systemPrompt, state, _config, logs, "NVIDIA search answer");
    const rendered = renderAnswer(answer.text, answer.logs) + formatSourcesTag(results);
    return { searchResults: results, messages: [new AIMessage(rendered)] };
  } catch (error) {
    console.error("NVIDIA search answer error:", error instanceof Error ? error.message : error);
    return { messages: [errorAnswer("Unable to fetch search results", error)] };
  }
};

const appData = async (
  _config: RunnableConfig
): Promise<typeof AgentStateAnnotation.Update> => {
  const appEvent = "Classifying search intent";
  await copilotKitEmitMessage(_config, `<status>${appEvent}</status>`);
  return {
    appEvent,
    logs: [appEvent],
  };
}

const CLASSIFIER_PROMPT =
  "Decide whether the user's LATEST message needs real-time web data (news, prices, scores, weather, recent events, anything " +
  "time-sensitive or after your training) or can be answered from general knowledge / the conversation itself. " +
  "Use the conversation to resolve follow-ups. If search is needed, write a standalone web search query that includes any " +
  "context from earlier turns. Output ONLY JSON: {\"needs_search\": boolean, \"query\": \"string\", \"reason\": \"string\"}";

/**
 * Decides with an NVIDIA-hosted model whether the latest message needs live web search,
 * and rewrites it into a standalone search query using recent conversation turns.
 */
const nvidiaClassify = async (
  state: typeof AgentStateAnnotation.State,
  _config: RunnableConfig
): Promise<typeof AgentStateAnnotation.Update> => {
  const latest = lastUserText(state.messages as any);
  try {
    const res = await withTimeout(
      getNvidiaClient("classify").invoke([
        ["system", `${CLASSIFIER_PROMPT} ${todayLine()}`],
        ["user", `Conversation so far:\n${recentTranscript(state.messages as any)}\n\nLatest message: ${latest}`],
      ] as any, silent(_config)),
      NVIDIA_TIMEOUT,
      "NVIDIA classify"
    );

    const { needsSearch, query } = parseClassification(contentText(res.content));
    const rawMsg = needsSearch ? "Routing: SEARCH" : "Routing: NO_SEARCH";
    await copilotKitEmitMessage(_config, `<status>${rawMsg}</status>`);
    return {
      needsSearch,
      searchQuery: query || latest,
      logs: [...(state.logs || []), rawMsg],
    };
  } catch (error) {
    console.error("NVIDIA classify error:", error instanceof Error ? error.message : error);
    const rawMsg = "Routing: NO_SEARCH (fallback)";
    await copilotKitEmitMessage(_config, `<status>${rawMsg}</status>`);
    return {
      needsSearch: false,
      searchQuery: latest,
      logs: [...(state.logs || []), rawMsg],
    };
  }
};

export const route = (
  state: any,
): "__end__" | "nvidiaSearchAnswer" | "cloudflareChat" => {
  return state.needsSearch ? "nvidiaSearchAnswer" : "cloudflareChat";
};

// Exported uncompiled so the Spacefast worker can compile it without a checkpointer.
export const workflow = new StateGraph(AgentStateAnnotation)
  .addNode("appData", appData)
  .addNode("nvidiaClassify", nvidiaClassify)
  .addNode("cloudflareChat", cloudflareChat)
  .addNode("nvidiaSearchAnswer", nvidiaSearchAnswer)
  .addEdge("__start__", "appData")
  .addEdge("appData", "nvidiaClassify")
  .addConditionalEdges("nvidiaClassify", route)
  .addEdge("cloudflareChat", "__end__")
  .addEdge("nvidiaSearchAnswer", "__end__");

class LimitedMemorySaver extends MemorySaver {
  private maxCheckpoints: number;
  private checkpointCounts: Map<string, number> = new Map();
  private checkpointTracker: Map<string, any> = new Map();

  constructor(maxCheckpoints: number = 5) {
    super();
    this.maxCheckpoints = maxCheckpoints;
  }

  async put(config: RunnableConfig, checkpoint: any, metadata: any): Promise<RunnableConfig> {
    const threadId = config.configurable?.thread_id || "default";
    
    // Track checkpoint count for this thread
    const count = this.checkpointCounts.get(threadId) || 0;
    this.checkpointCounts.set(threadId, count + 1);
    
    // Store checkpoint metadata with thread-specific key
    const key = `${threadId}:${checkpoint.id}`;
    this.checkpointTracker.set(key, { checkpoint, metadata, timestamp: Date.now() });
    
    // Clean up old checkpoints if limit exceeded
    if (count >= this.maxCheckpoints) {
      this.cleanupOldCheckpoints(threadId);
    }
    
    return super.put(config, checkpoint, metadata);
  }

  private cleanupOldCheckpoints(threadId: string) {
    // Get all checkpoints for this thread
    const threadCheckpoints: Array<{ key: string; timestamp: number }> = [];
    
    for (const [key, value] of this.checkpointTracker.entries()) {
      if (key.startsWith(`${threadId}:`)) {
        threadCheckpoints.push({ key, timestamp: value.timestamp });
      }
    }
    
    // Sort by timestamp (oldest first)
    threadCheckpoints.sort((a, b) => a.timestamp - b.timestamp);
    
    // Remove oldest checkpoints beyond the limit
    const toRemove = threadCheckpoints.length - this.maxCheckpoints;
    if (toRemove > 0) {
      for (let i = 0; i < toRemove; i++) {
        this.checkpointTracker.delete(threadCheckpoints[i].key);
      }
      console.log(`Cleaned up ${toRemove} old checkpoint(s) for thread ${threadId}`);
    }
  }
}

const MAX_CHECKPOINT_HISTORY = Number(process.env.MAX_CHECKPOINT_HISTORY || 5);
const memory = new LimitedMemorySaver(MAX_CHECKPOINT_HISTORY);

export const graph = workflow.compile({
  checkpointer: memory,
});
