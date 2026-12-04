/**
 * Live web search via the LangChain Exa integration (@langchain/exa + exa-js).
 * Results are passed to the answering model as grounding context.
 */

import Exa from "exa-js";
import { ExaSearchResults } from "@langchain/exa";

export interface WebResult {
  title: string;
  url: string;
  publishedDate?: string;
  text: string;
}

const NUM_RESULTS = Number(process.env.EXA_NUM_RESULTS || 5);
const MAX_CHARS_PER_RESULT = Number(process.env.EXA_MAX_CHARS || 1500);

type ExaContents = { text: { maxCharacters: number } };
let exaTool: ExaSearchResults<ExaContents> | null = null;

/**
 * Lazily builds the Exa search tool (env is read on first use; EXA_BASE_URL is for tests).
 */
function getExaTool(): ExaSearchResults<ExaContents> {
  if (!exaTool) {
    const apiKey = process.env.EXA_API_KEY;
    if (!apiKey) throw new Error("EXA_API_KEY is not set");
    exaTool = new ExaSearchResults<ExaContents>({
      client: new Exa(apiKey, process.env.EXA_BASE_URL || undefined),
      searchArgs: { numResults: NUM_RESULTS, type: "auto", text: { maxCharacters: MAX_CHARS_PER_RESULT } },
    });
  }
  return exaTool;
}

/**
 * Runs an Exa search and returns normalized results (title, url, date, text excerpt).
 * The tool run is detached from the graph's callbacks (callbacks: []): otherwise LangGraph
 * streams it to CopilotKit as a tool call, which breaks the turn's final message in the UI.
 */
export async function searchWeb(query: string): Promise<WebResult[]> {
  const raw = await getExaTool().invoke(query, { callbacks: [] });
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return (Array.isArray(parsed?.results) ? parsed.results : []).map((r: any) => ({
    title: String(r?.title || r?.url || "Untitled"),
    url: String(r?.url || ""),
    publishedDate: r?.publishedDate ? String(r.publishedDate).slice(0, 10) : undefined,
    text: String(r?.text || "").slice(0, MAX_CHARS_PER_RESULT),
  }));
}

/**
 * Numbered result blocks for the system prompt, so the model can cite them as [n].
 */
export function formatResultsForPrompt(results: WebResult[]): string {
  if (!results.length) return "(no web results were found)";
  return results
    .map((r, i) => `[${i + 1}] ${r.title}\nURL: ${r.url}${r.publishedDate ? `\nPublished: ${r.publishedDate}` : ""}\n${r.text}`)
    .join("\n\n");
}
