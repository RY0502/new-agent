/**
 * Turns the graph's message state into model-ready conversation history.
 * Assistant turns are stored in the UI's A2UI tag format (status logs, <a2-*> tags); for
 * the model they are reduced to readable text so the history stays compact and clear.
 */

import { AIMessage, BaseMessage, HumanMessage } from "@langchain/core/messages";

const MAX_ASSISTANT_CHARS = Number(process.env.HISTORY_MAX_ASSISTANT_CHARS || 2000);
const STATUS_BLOCK = /<(a2-)?status>[\s\S]*?<\/(a2-)?status>/gi;
const SECTION_BLOCK = /<(a2-)?section>[\s\S]*?<\/(a2-)?section>/gi;
const ANY_TAG = /<\/?[a-z][\w-]*(\s[^>]*)?>/gi;

type Role = "user" | "assistant" | "other";

/**
 * Flattens message content (string or content parts) to plain text.
 */
export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((p: any) => (typeof p === "string" ? p : p?.type === "text" ? p.text ?? "" : "")).join(" ").trim();
  }
  return typeof (content as any)?.text === "string" ? (content as any).text : "";
}

/**
 * Classifies LangChain messages and plain {role, content} objects alike.
 */
function roleOf(message: any): Role {
  const type = typeof message?._getType === "function" ? message._getType() : message?.type ?? message?.role;
  if (type === "human" || type === "user") return "user";
  if (type === "ai" || type === "assistant") return "assistant";
  return "other";
}

/**
 * Reduces a rendered assistant reply to readable text: drops status logs and section
 * headings, unwraps A2UI tags and caps the length.
 */
export function cleanAssistantText(text: string): string {
  const cleaned = text
    .replace(STATUS_BLOCK, " ")
    .replace(SECTION_BLOCK, " ")
    .replace(ANY_TAG, "\n")
    .replace(/[\u200b]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return cleaned.length > MAX_ASSISTANT_CHARS ? `${cleaned.slice(0, MAX_ASSISTANT_CHARS)}…` : cleaned;
}

/**
 * Full conversation as Human/AI messages, with empty turns (e.g. status-only) removed.
 */
export function toConversation(messages: unknown[] = []): BaseMessage[] {
  const out: BaseMessage[] = [];
  for (const message of messages) {
    const role = roleOf(message);
    const raw = contentText((message as any)?.content);
    if (role === "user" && raw.trim()) out.push(new HumanMessage(raw.trim()));
    else if (role === "assistant") {
      const text = cleanAssistantText(raw);
      if (text) out.push(new AIMessage(text));
    }
  }
  return out;
}

/**
 * Text of the latest user message.
 */
export function lastUserText(messages: unknown[] = []): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (roleOf(messages[i]) === "user") return contentText((messages[i] as any)?.content).trim();
  }
  return "";
}

/**
 * Compact "User:/Assistant:" transcript of the last turns, for the routing classifier.
 */
export function recentTranscript(messages: unknown[] = [], turns = 6, maxChars = 400): string {
  return toConversation(messages)
    .slice(-turns)
    .map((m) => {
      const text = contentText(m.content);
      return `${m._getType() === "human" ? "User" : "Assistant"}: ${text.length > maxChars ? `${text.slice(0, maxChars)}…` : text}`;
    })
    .join("\n");
}
