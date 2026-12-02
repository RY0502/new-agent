import {
  CopilotRuntime,
  ExperimentalEmptyAdapter,
  copilotRuntimeNextJSAppRouterEndpoint,
} from "@copilotkit/runtime";
import { LangGraphAgent } from "@copilotkit/runtime/langgraph";
import { HttpAgent } from "@ag-ui/client";
import { NextRequest } from "next/server";

// 1. You can use any service adapter here for multi-agent support. We use
//    the empty adapter since we're only using one agent.
const serviceAdapter = new ExperimentalEmptyAdapter();

/**
 * Picks the agent backend from env:
 * - AGENT_URL set   -> Spacefast worker (AG-UI over HTTP), optional AGENT_API_KEY bearer.
 * - otherwise       -> LangGraph dev server (Oracle VM) at LANGGRAPH_DEPLOYMENT_URL.
 */
function createAgent() {
  if (process.env.AGENT_URL) {
    const headers: Record<string, string> = process.env.AGENT_API_KEY
      ? { Authorization: `Bearer ${process.env.AGENT_API_KEY}` }
      : {};
    return new HttpAgent({ url: process.env.AGENT_URL, headers });
  }
  return new LangGraphAgent({
    deploymentUrl: process.env.LANGGRAPH_DEPLOYMENT_URL || "http://localhost:8123",
    graphId: "starterAgent",
    langsmithApiKey: process.env.LANGSMITH_API_KEY || "",
  });
}

// 2. Create the CopilotRuntime instance with the selected agent backend.
// CopilotKit 1.51.4 pins two @ag-ui/client versions (0.0.43 for its runtime, 0.0.42 for its
// internal packages). They are runtime-compatible, but under npm TypeScript sees two class
// declarations, so the agent is typed through the runtime's own agents map.
type RuntimeAgents = NonNullable<ConstructorParameters<typeof CopilotRuntime>[0]>["agents"];
const runtime = new CopilotRuntime({
  agents: {
    starterAgent: createAgent(),
  } as unknown as RuntimeAgents,
});

// 3. Build a Next.js API route that handles the CopilotKit runtime requests.
export const POST = async (req: NextRequest) => {
  const { handleRequest } = copilotRuntimeNextJSAppRouterEndpoint({
    runtime,
    serviceAdapter,
    endpoint: "/api/copilotkit",
  });

  return handleRequest(req);
};
