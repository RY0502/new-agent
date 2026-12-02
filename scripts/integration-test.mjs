#!/usr/bin/env node
/**
 * UI <-> agent integration test.
 *
 * Starts the agent and the web UI locally, opens the UI in a real browser, sends a chat
 * message and verifies the agent's AG-UI events stream back into the chat:
 *   - the CopilotKit runtime route (/api/copilotkit) answers 200,
 *   - agent-generated A2UI markup (<a2-section> + a content component) renders, which
 *     proves the graph really ran on the agent side (live status steps are logged too),
 *   - the run finishes with an assistant answer and the UI becomes idle again.
 *
 * Modes:
 *   langgraph  Oracle VM setup: `langgraphjs dev` on :8123, web uses LangGraphAgent.
 *   spacefast  Spacefast worker bundle served locally on :8787, web uses the AG-UI HttpAgent.
 *   all        both (default).
 *
 * Uses the real keys in apps/agent/.env. LLM provider failures (e.g. quota/tier) still
 * produce an agent reply, so they are reported but do not fail the connectivity check.
 *
 * --mock-llm replaces Cloudflare Workers AI and NVIDIA with a local OpenAI-compatible mock
 * (no keys or quota needed) and additionally asserts the exact provider requests and answer.
 *
 * Usage: node scripts/integration-test.mjs [langgraph|spacefast|all] [--headed] [--mock-llm] [--prompt="..."]
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_DIR = join(ROOT, "apps/agent");
const WEB_DIR = join(ROOT, "apps/web");
const WEB_PORT = 3100;
const LANGGRAPH_PORT = 8123;
const WORKER_PORT = 8787;
const PROMPT = (process.argv.find((a) => a.startsWith("--prompt=")) || "").slice(9) || "Hello! In one sentence, what can you do?";
const RUN_TIMEOUT_MS = 180_000;
const MOCK_LLM_PORT = 8791;
const MOCK_ANSWER = "Mock Workers AI answer: integration path verified.";

const mode = process.argv.find((a) => ["langgraph", "spacefast", "all"].includes(a)) || "all";
const headed = process.argv.includes("--headed");
const mockLlm = process.argv.includes("--mock-llm");
const children = [];

/**
 * Prints a timestamped progress line.
 */
function log(message) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

/**
 * Spawns a long-running process in its own process group (so teardown kills its children too).
 */
function start(name, command, args, { cwd, env = {} }) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const tail = [];
  const keep = (chunk) => {
    tail.push(...chunk.toString().split("\n"));
    tail.splice(0, Math.max(0, tail.length - 40));
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const entry = { name, child, tail };
  children.push(entry);
  return entry;
}

/**
 * Kills every started process group.
 */
function stopAll() {
  for (const { child } of children.splice(0)) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

/**
 * Runs a command to completion; rejects on a non-zero exit.
 */
function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("exit", (code) => (code === 0 ? resolve(output) : reject(new Error(`${command} ${args.join(" ")} failed:\n${output}`))));
  });
}

/**
 * Polls a URL until it answers with the expected status, or throws with the process log tail.
 */
async function waitForHttp(url, { proc, timeoutMs = 240_000, okStatus = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc && proc.child.exitCode !== null) throw new Error(`${proc.name} exited early:\n${proc.tail.join("\n")}`);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.status === okStatus) return res;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for ${url}${proc ? `\n${proc.tail.join("\n")}` : ""}`);
}

/**
 * Reads apps/agent/.env (secrets are passed through, never printed).
 */
function agentEnv() {
  return parseEnv(readFileSync(join(AGENT_DIR, ".env"), "utf8"));
}

/**
 * OpenAI-compatible mock for both providers. /nvidia answers the routing JSON (wrapped in a
 * code fence, like small models often do); /cloudflare answers A2UI JSON. Supports stream=true.
 */
async function startMockLlm() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = body ? JSON.parse(body) : {};
    const provider = req.url.startsWith("/nvidia") ? "nvidia" : "cloudflare";
    requests.push({ provider, path: req.url, auth: req.headers.authorization, model: json.model, maxTokens: json.max_tokens ?? json.max_completion_tokens, stream: !!json.stream, thinkingOff: json.chat_template_kwargs?.enable_thinking === false });
    const content =
      provider === "nvidia"
        ? '```json\n{"needs_search": false, "reason": "general knowledge"}\n```'
        : JSON.stringify({ components: [{ Result: { content: MOCK_ANSWER } }, { Badges: { items: ["mock", "cloudflare"] } }] });
    const id = `chatcmpl-${requests.length}`;
    if (json.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta, finish = null) =>
        res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: json.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      send({ role: "assistant", content: "" });
      for (let i = 0; i < content.length; i += 40) send({ content: content.slice(i, i + 40) });
      send({}, "stop");
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id, object: "chat.completion", created: 0, model: json.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
  await new Promise((resolve) => server.listen(MOCK_LLM_PORT, "127.0.0.1", resolve));
  return { server, requests };
}

/**
 * Provider overrides pointing the agent at the mock (empty when using real providers).
 */
function llmEnv() {
  if (!mockLlm) return {};
  const base = `http://127.0.0.1:${MOCK_LLM_PORT}`;
  return {
    CLOUDFLARE_BASE_URL: `${base}/cloudflare/v1`,
    CLOUDFLARE_ACCOUNT_ID: "mock-account",
    CLOUDFLARE_API_TOKEN: "mock-cf-token",
    NVIDIA_BASE_URL: `${base}/nvidia/v1`,
    NVIDIA_API_KEY: "mock-nv-key",
  };
}

/**
 * Serves the Spacefast worker bundle with Node's http server (fetch-handler adapter).
 */
async function startWorkerServer() {
  await run("npm", ["run", "build:spacefast"], AGENT_DIR);
  const { default: worker } = await import(pathToFileURL(join(AGENT_DIR, "dist-spacefast/handler.js")).href);
  const env = { ...agentEnv(), ...llmEnv() };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://127.0.0.1:${WORKER_PORT}${req.url}`, { method: req.method, headers: req.headers, body });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    res.end();
  });
  await new Promise((resolve) => server.listen(WORKER_PORT, "127.0.0.1", resolve));
  return server;
}

/**
 * Starts the agent for the given mode and returns the env the web app needs to reach it.
 */
async function startAgent(agentMode) {
  if (agentMode === "langgraph") {
    const proc = start("langgraph", "npx", ["--no", "--", "langgraphjs", "dev", "--host", "127.0.0.1", "--port", String(LANGGRAPH_PORT), "--no-browser"], {
      cwd: AGENT_DIR,
      env: llmEnv(),
    });
    await waitForHttp(`http://127.0.0.1:${LANGGRAPH_PORT}/ok`, { proc });
    return { close: async () => {}, webEnv: { LANGGRAPH_DEPLOYMENT_URL: `http://127.0.0.1:${LANGGRAPH_PORT}`, AGENT_URL: "" } };
  }
  const server = await startWorkerServer();
  const health = await (await waitForHttp(`http://127.0.0.1:${WORKER_PORT}/health?deep=1`)).json();
  if (health.graph !== "ready") throw new Error(`Worker graph not ready: ${JSON.stringify(health)}`);
  const env = agentEnv();
  return {
    close: () => new Promise((resolve) => server.close(resolve)),
    webEnv: { AGENT_URL: `http://127.0.0.1:${WORKER_PORT}/agent`, AGENT_API_KEY: env.AGENT_API_KEY || "" },
  };
}

/**
 * Opens the UI, sends PROMPT and waits for the agent's streamed reply. Returns what rendered.
 */
async function chatThroughUi() {
  const browser = await chromium.launch({ headless: !headed });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const runtimeStatuses = [];
  const pageErrors = [];
  page.on("response", (r) => r.url().includes("/api/copilotkit") && runtimeStatuses.push(r.status()));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  // Record every agent status step that appears at any point (some are replaced at run end).
  await page.addInitScript(() => {
    const seen = new Set();
    window.__statusSeen = seen;
    new MutationObserver(() => {
      document.querySelectorAll("a2-status").forEach((s) => {
        (s.text || s.getAttribute("text") || s.textContent || "").split(/\n+/).map((t) => t.trim()).filter(Boolean).forEach((t) => seen.add(t));
      });
    }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  try {
    await page.goto(`http://127.0.0.1:${WEB_PORT}/`, { waitUntil: "networkidle", timeout: 120_000 });
    // Google sign-in can't be automated: hide the sign-in gate (test only).
    await page.evaluate(() => document.querySelector(".auth-gate")?.remove());
    const box = page.locator(".dai-composer textarea");
    await box.fill(PROMPT);
    await page.locator('[aria-label="Send message"]').waitFor({ state: "visible" });
    await box.press("Enter");

    await page.locator(".copilotKitUserMessage", { hasText: PROMPT }).waitFor({ timeout: 15_000 });
    await page.locator(".copilotKitAssistantMessage").first().waitFor({ timeout: RUN_TIMEOUT_MS });
    // Finished when the stop button is gone and no thinking indicator remains.
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="Stop generating"]') && !document.querySelector(".dai-thinking"),
      null,
      { timeout: RUN_TIMEOUT_MS, polling: 500 },
    );
    return await page.evaluate(() => ({
      statusSteps: [...window.__statusSeen],
      assistantText: [...document.querySelectorAll(".copilotKitAssistantMessage")].map((m) => m.innerText.trim()).join("\n---\n"),
      a2Components: [...document.querySelectorAll(".copilotKitAssistantMessage *")].map((e) => e.tagName.toLowerCase()).filter((t) => t.startsWith("a2-")),
    })).then((r) => ({ ...r, runtimeStatuses, pageErrors }));
  } finally {
    await browser.close();
  }
}

/**
 * Runs one full scenario: agent + web up, chat through the UI, assertions.
 */
async function scenario(agentMode) {
  log(`=== ${agentMode}: starting agent${mockLlm ? " (mock LLM providers)" : ""}`);
  const mock = mockLlm ? await startMockLlm() : null;
  const agent = await startAgent(agentMode);
  try {
    log(`${agentMode}: agent up, starting web UI on :${WEB_PORT}`);
    const web = start("web", "npx", ["--no", "--", "next", "dev", "-p", String(WEB_PORT), "-H", "127.0.0.1"], { cwd: WEB_DIR, env: agent.webEnv });
    await waitForHttp(`http://127.0.0.1:${WEB_PORT}/`, { proc: web });
    log(`${agentMode}: web up, sending a message through the UI`);
    const result = await chatThroughUi();

    const steps = result.statusSteps.join(" | ");
    const checks = {
      "runtime /api/copilotkit answered 200": result.runtimeStatuses.length > 0 && result.runtimeStatuses.every((s) => s === 200),
      // The agent always opens with an <a2-section>, followed by at least one content component.
      "agent A2UI output rendered (graph ran)":
        result.a2Components.includes("a2-section") && result.a2Components.some((t) => !["a2-section", "a2-status"].includes(t)),
      "assistant answer rendered": result.assistantText.length > 0,
      "no browser errors": result.pageErrors.length === 0,
    };
    if (mock) {
      const nv = mock.requests.find((r) => r.provider === "nvidia");
      const cf = mock.requests.find((r) => r.provider === "cloudflare");
      checks["NVIDIA request: /v1/chat/completions, Bearer key, nemotron-3.5-lightning, thinking off"] =
        nv?.path === "/nvidia/v1/chat/completions" && nv.auth === "Bearer mock-nv-key" && nv.model === "nvidia/nemotron-3.5-lightning-30b-a3b" && nv.thinkingOff;
      checks["Cloudflare request: /v1/chat/completions, Bearer token, llama-3.3-70b, max_tokens 4096"] =
        cf?.path === "/cloudflare/v1/chat/completions" && cf.auth === "Bearer mock-cf-token" && cf.model === "@cf/meta/llama-3.3-70b-instruct-fp8-fast" && cf.maxTokens === 4096;
      checks["mock answer rendered (A2UI parsed)"] = result.assistantText.includes(MOCK_ANSWER) && result.a2Components.includes("a2-badges");
      log(`${agentMode}: provider calls: ${mock.requests.map((r) => `${r.provider}(${r.model}, stream=${r.stream})`).join(", ")}`);
    }
    const providerError = /Unable to (process request|fetch search results)/.test(result.assistantText);
    for (const [name, ok] of Object.entries(checks)) log(`${agentMode}: ${ok ? "PASS" : "FAIL"}  ${name}`);
    log(`${agentMode}: status steps: ${steps || "(none)"}`);
    log(`${agentMode}: a2 components: ${[...new Set(result.a2Components)].join(", ") || "(none)"}`);
    log(`${agentMode}: answer: ${result.assistantText.replace(/\s+/g, " ").slice(0, 300)}`);
    if (providerError) log(`${agentMode}: NOTE the agent replied, but an LLM provider call failed (see answer above).`);
    if (result.pageErrors.length) log(`${agentMode}: browser errors: ${result.pageErrors.join(" | ")}`);
    return Object.values(checks).every(Boolean);
  } finally {
    stopAll();
    await agent.close();
    if (mock) await new Promise((resolve) => mock.server.close(resolve));
    await new Promise((r) => setTimeout(r, 1500));
  }
}

process.on("SIGINT", () => {
  stopAll();
  process.exit(130);
});

const modes = mode === "all" ? ["langgraph", "spacefast"] : [mode];
let failed = false;
try {
  for (const m of modes) failed = !(await scenario(m)) || failed;
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  stopAll();
}
log(failed ? "INTEGRATION TEST FAILED" : "INTEGRATION TEST PASSED");
process.exit(failed ? 1 : 0);
