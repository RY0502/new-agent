/**
 * Answer generation over the full conversation history.
 *
 * Uses LangChain's createAgent with the built-in summarizationMiddleware: when the
 * conversation exceeds HISTORY_SUMMARY_TRIGGER_TOKENS, older turns are condensed into a
 * summary (by the NVIDIA model) and only the last HISTORY_KEEP_MESSAGES are kept verbatim,
 * so long chats stay within the model's context window.
 */

import { countTokensApproximately, createAgent, summarizationMiddleware } from "langchain";
import type { BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { ChatOpenAI } from "@langchain/openai";
import { getNvidiaClient } from "./llm-providers";
import { contentText } from "./conversation";

const SUMMARY_TRIGGER_TOKENS = Number(process.env.HISTORY_SUMMARY_TRIGGER_TOKENS || 6000);
const KEEP_MESSAGES = Number(process.env.HISTORY_KEEP_MESSAGES || 6);
// Prefix the middleware puts on the summary message it inserts.
const SUMMARY_PREFIX = "Here is a summary of the conversation to date:";

export interface AnswerResult {
  text: string;
  /** Number of earlier messages folded into a summary this turn (0 when none). */
  summarizedMessages: number;
}

/**
 * Predicts whether the summarization middleware will condense this history (same approximate
 * token counter and thresholds), so the UI can show a live status before the model call.
 */
export async function willSummarize(history: BaseMessage[]): Promise<boolean> {
  if (history.length <= KEEP_MESSAGES) return false;
  return (await countTokensApproximately(history)) >= SUMMARY_TRIGGER_TOKENS;
}

/**
 * Runs one answer turn: system prompt + (summarized) history -> final assistant text.
 * `config` should be a CopilotKit-customized config with emitMessages=false, so the raw
 * A2UI JSON tokens are not streamed into the chat (the node emits the rendered answer).
 */
export async function runAnswerAgent(
  model: ChatOpenAI,
  systemPrompt: string,
  history: BaseMessage[],
  config?: RunnableConfig,
): Promise<AnswerResult> {
  const agent = createAgent({
    model,
    systemPrompt,
    middleware: [
      summarizationMiddleware({
        model: getNvidiaClient("summary"),
        trigger: { tokens: SUMMARY_TRIGGER_TOKENS },
        keep: { messages: KEEP_MESSAGES },
      }),
    ],
  });
  const result = await agent.invoke({ messages: history }, config);
  const last = result.messages[result.messages.length - 1];
  const summarized = result.messages.some((m) => contentText(m.content).startsWith(SUMMARY_PREFIX));
  // After summarizing, the state holds: summary + kept messages + the new answer.
  const kept = result.messages.length - 2;
  return { text: contentText(last?.content), summarizedMessages: summarized ? Math.max(1, history.length - kept) : 0 };
}
