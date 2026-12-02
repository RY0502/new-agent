/**
 * Spacefast Functions worker entry for the agent.
 *
 * Routes:
 *   GET  /health  liveness probe (?deep=1 also loads and compiles the graph)
 *   POST /agent   AG-UI endpoint (server-sent events), consumed by CopilotKit's HttpAgent
 *
 * The graph runs statelessly per request: AG-UI sends the full chat history on every run,
 * so no checkpointer is needed (worker isolates are ephemeral anyway).
 */

import { isAIMessage } from "@langchain/core/messages";
import { AgUiEvent, RunAgentInput, contentToText, encodeSse, textMessageEvents, toLangChainMessages } from "./ag-ui";

type Env = Record<string, unknown>;
type Graph = { invoke: (input: unknown, config?: unknown) => Promise<{ messages?: any[] }> };

const EMIT_MESSAGE_EVENT = "copilotkit_manually_emit_message";
const KEEP_ALIVE_MS = 15000;
const JSON_HEADERS = { "Content-Type": "application/json" };

let graphPromise: Promise<Graph> | null = null;

/**
 * Copies string bindings from the worker env into process.env, where the agent and the
 * LangChain clients read their configuration. Callbacks run inline so custom events
 * are delivered before invoke() resolves.
 */
function applyEnv(env: Env): void {
  const g = globalThis as any;
  g.process ??= { env: {} };
  g.process.env ??= {};
  g.process.env.LANGCHAIN_CALLBACKS_BACKGROUND ??= "false";
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value === "string") g.process.env[key] = value;
  }
}

/**
 * Lazily imports and compiles the graph once per isolate, after env has been applied.
 * A failed import is not cached so the next request can retry.
 */
function getGraph(): Promise<Graph> {
  graphPromise ??= import("../agent.js")
    .then((m) => m.workflow.compile() as unknown as Graph)
    .catch((error) => {
      graphPromise = null;
      throw error;
    });
  return graphPromise;
}

/**
 * Checks the optional shared secret. When AGENT_API_KEY is unset the endpoint is open.
 */
function isAuthorized(request: Request, env: Env): boolean {
  const key = env.AGENT_API_KEY;
  if (typeof key !== "string" || key.length === 0) return true;
  return request.headers.get("authorization") === `Bearer ${key}`;
}

/**
 * Returns the assistant messages the graph appended after the input history.
 */
function newAssistantTexts(result: { messages?: any[] }, inputCount: number): Array<{ id?: string; text: string }> {
  return (result?.messages ?? [])
    .slice(inputCount)
    .filter((m) => isAIMessage(m))
    .map((m) => ({ id: m.id, text: contentToText(m.content) }));
}

/**
 * Runs the graph and streams AG-UI events: status messages emitted by the nodes are
 * forwarded live, then the final assistant message, then RUN_FINISHED (or RUN_ERROR).
 */
function runAgentStream(input: RunAgentInput): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const threadId = input.threadId || crypto.randomUUID();
  const runId = input.runId || crypto.randomUUID();
  let closed = false;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (!closed) controller.enqueue(encoder.encode(chunk));
      };
      const send = (events: AgUiEvent[]) => events.forEach((event) => write(encodeSse(event)));
      const ping = setInterval(() => write(": ping\n\n"), KEEP_ALIVE_MS);

      send([{ type: "RUN_STARTED", threadId, runId }]);
      try {
        const graph = await getGraph();
        const messages = toLangChainMessages(input.messages);
        const onCustomEvent = (name: string, data: any) => {
          if (name === EMIT_MESSAGE_EVENT && data?.message) {
            send(textMessageEvents(data.message_id || crypto.randomUUID(), String(data.message)));
          }
        };
        const result = await graph.invoke({ messages }, { callbacks: [{ handleCustomEvent: onCustomEvent }] });
        for (const { id, text } of newAssistantTexts(result, messages.length)) {
          send(textMessageEvents(id || crypto.randomUUID(), text));
        }
        send([{ type: "RUN_FINISHED", threadId, runId }]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[agent] run failed:", message);
        send([{ type: "RUN_ERROR", message }]);
      } finally {
        clearInterval(ping);
        if (!closed) controller.close();
        closed = true;
      }
    },
    cancel() {
      closed = true;
    },
  });
}

/**
 * Handles GET /health. With ?deep=1 the graph is loaded too, proving the bundle and env work.
 */
async function handleHealth(url: URL): Promise<Response> {
  if (url.searchParams.get("deep") !== "1") {
    return new Response(JSON.stringify({ status: "ok", runtime: "spacefast" }), { headers: JSON_HEADERS });
  }
  try {
    await getGraph();
    return new Response(JSON.stringify({ status: "ok", runtime: "spacefast", graph: "ready" }), { headers: JSON_HEADERS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ status: "error", graph: message }), { status: 500, headers: JSON_HEADERS });
  }
}

/**
 * Handles POST /agent: validates auth and body, then returns the SSE stream.
 */
async function handleAgent(request: Request, env: Env): Promise<Response> {
  if (!isAuthorized(request, env)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: JSON_HEADERS });
  }
  let input: RunAgentInput;
  try {
    input = (await request.json()) as RunAgentInput;
  } catch {
    return new Response(JSON.stringify({ error: "invalid_json" }), { status: 400, headers: JSON_HEADERS });
  }
  return new Response(runAgentStream(input), {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}

export default {
  /**
   * Worker fetch entry: routes requests to the health check or the AG-UI endpoint.
   */
  async fetch(request: Request, env: Env): Promise<Response> {
    applyEnv(env);
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return handleHealth(url);
    }
    if (request.method === "POST" && url.pathname === "/agent") {
      return handleAgent(request, env);
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: JSON_HEADERS });
  },
};
