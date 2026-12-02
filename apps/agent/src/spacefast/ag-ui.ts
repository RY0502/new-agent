/**
 * Minimal AG-UI protocol helpers for the Spacefast worker.
 * Only the events this agent produces are modelled (run lifecycle + text messages).
 */

import { AIMessage, BaseMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";

export type AgUiEvent =
  | { type: "RUN_STARTED"; threadId: string; runId: string }
  | { type: "RUN_FINISHED"; threadId: string; runId: string }
  | { type: "RUN_ERROR"; message: string; code?: string }
  | { type: "TEXT_MESSAGE_START"; messageId: string; role: "assistant" }
  | { type: "TEXT_MESSAGE_CONTENT"; messageId: string; delta: string }
  | { type: "TEXT_MESSAGE_END"; messageId: string };

export interface AgUiMessage {
  id?: string;
  role: string;
  content?: unknown;
}

export interface RunAgentInput {
  threadId?: string;
  runId?: string;
  messages?: AgUiMessage[];
}

/**
 * Serializes one AG-UI event as a server-sent-event frame.
 */
export function encodeSse(event: AgUiEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * Returns the START/CONTENT/END event triple for one complete assistant message.
 * AG-UI rejects empty deltas, so CONTENT is omitted for empty text.
 */
export function textMessageEvents(messageId: string, text: string): AgUiEvent[] {
  return [
    { type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
    ...(text ? [{ type: "TEXT_MESSAGE_CONTENT" as const, messageId, delta: text }] : []),
    { type: "TEXT_MESSAGE_END", messageId },
  ];
}

/**
 * Extracts plain text from AG-UI message content (a string or an array of input parts).
 */
export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: any) => (typeof part === "string" ? part : part?.type === "text" ? part.text ?? "" : ""))
    .join("")
    .trim();
}

/**
 * Converts AG-UI chat messages into LangChain messages; tool/activity messages are dropped.
 */
export function toLangChainMessages(messages: AgUiMessage[] = []): BaseMessage[] {
  const out: BaseMessage[] = [];
  for (const m of messages) {
    const text = contentToText(m.content);
    if (m.role === "user") out.push(new HumanMessage({ content: text, id: m.id }));
    else if (m.role === "assistant") out.push(new AIMessage({ content: text, id: m.id }));
    else if (m.role === "system" || m.role === "developer") out.push(new SystemMessage({ content: text, id: m.id }));
  }
  return out;
}
