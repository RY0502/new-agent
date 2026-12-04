# AGENTS.md

Monorepo (npm workspaces, npm only; lockfile: package-lock.json): `apps/agent` (LangGraph agent) and `apps/web` (Next.js 16 + CopilotKit 1.51.4).

## Verify
- Install: `npm install` (root `.npmrc` sets legacy-peer-deps for CopilotKit optional peers; CI uses `npm ci`)
- Typecheck agent: `npx --no -- tsc --noEmit -p apps/agent/tsconfig.json`
- Typecheck web: `npx --no -- tsc --noEmit -p apps/web/tsconfig.json`
- Build web: `npm run build -w web` (all apps: `npm run build` via turbo)
- Build Spacefast worker: `npm run build:spacefast -w agent` (fails if bundle > 24 MiB)
- UI <-> agent integration test: `npm run test:integration -- [langgraph|spacefast|all]` (scripts/integration-test.mjs).
  Starts the agent + web on :8123/:8787/:3100, chats through the real UI in headless Chromium (sign-in gate hidden),
  and checks /api/copilotkit 200, agent A2UI output + status steps rendered. Uses real keys from apps/agent/.env;
  LLM provider errors are reported as NOTE (connectivity still passes). Add `--headed` to watch.
  `--mock-llm` swaps Cloudflare/NVIDIA for a local OpenAI-compatible mock (no keys needed) and asserts the exact provider requests.

## LLM providers (apps/agent/src/llm-providers.ts)
- Main answers: Cloudflare Workers AI via OpenAI-compatible API (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,
  model `CLOUDFLARE_MODEL`, default `@cf/meta/llama-3.3-70b-instruct-fp8-fast`). Always set max_tokens (Workers AI default is 256).
- Routing classifier: NVIDIA API (`NVIDIA_API_KEY`, `NVIDIA_MODEL` default `nvidia/nemotron-3.5-lightning-30b-a3b`, sent with `chat_template_kwargs.enable_thinking=false` (otherwise it returns empty content), timeout `NVIDIA_TIMEOUT`).
- Live search: Exa via `@langchain/exa` (`EXA_API_KEY`, `EXA_NUM_RESULTS`, `EXA_TIMEOUT`); results ground the NVIDIA answer.
  The client is exa-js 2.x (pinned direct dep; @langchain/exa bundles 1.x, which lacks `maxAgeHours`). Contents are
  live by default (`contents.maxAgeHours=0`, override with `EXA_MAX_AGE_HOURS`); the mock test asserts it
  (`nvidiaSearchAnswer`). Graph: appData -> nvidiaClassify (also rewrites a standalone search query) -> cloudflareChat | webSearch -> nvidiaSearchAnswer.
- Answers use the full conversation (`src/conversation.ts`) through `createAgent` + `summarizationMiddleware` (`src/answer-agent.ts`;
  `HISTORY_SUMMARY_TRIGGER_TOKENS` default 6000, `HISTORY_KEEP_MESSAGES` default 6, summaries by NVIDIA).
- `*_BASE_URL` env vars (CLOUDFLARE/NVIDIA/EXA) override endpoints (used by the mock).
- Run local bins with `npx --no -- <bin> ...` (the `--` matters: without it npx eats flags like `-v`).
- `@langchain/langgraph-cli` is pinned to 1.1.13: newer CLIs require @langchain/langgraph >= 1.4 (agent uses 1.0.2).
- `eslint` in apps/web currently crashes on its FlatCompat config (pre-existing).
- `tsc`/`next dev` rewrite `apps/web/tsconfig.tsbuildinfo` and `apps/web/next-env.d.ts`; don't commit those changes.

## Deployment targets
- **Oracle VM (1GB, low memory)**: `pm2 start apps/agent/ecosystem.config.js` (langgraphjs dev on :8123 + schema prewarm),
  see `LOW_MEMORY_DEPLOYMENT.md` and `apps/agent/scripts/setup-1gb-vm.sh`. Web uses `LANGGRAPH_DEPLOYMENT_URL`.
- **Spacefast Functions (worker)**: `src/spacefast/handler.ts` exposes `GET /health[?deep=1]` and `POST /agent` (AG-UI SSE).
  Bundled by `scripts/build-spacefast.mjs` (esbuild, browser platform, `node:async_hooks` shimmed, catalogs as JSON imports).
  Publish from `apps/agent` with `npm run publish:spacefast` (never `sf publish .` inside `dist-spacefast`: the CLI
  walks up and publishes the whole `apps/agent` source tree). Secrets: copy `.env.server.example` to `.env.server`.
  Web switches to it when `AGENT_URL` (+ `AGENT_API_KEY`) is set.
- Local worker test (strict workerd, no nodejs_compat): wrangler.toml with `main = dist-spacefast/handler.js`,
  `compatibility_date = "2026-07-01"`, then `npx wrangler@4.165.0 dev --local`.

## Voice dictation (Cartesia)
- `apps/web/src/app/api/cartesia/token/route.ts` mints STT-only tokens from `CARTESIA_API_KEY` (server-only).
- `useCartesiaDictation` streams mic PCM16 (`public/worklets/pcm16-capture.js`) to `wss://api.cartesia.ai/stt/turns/websocket` (model `ink-2`).
- Text rules (spoken commands, long-pause newline) live in `apps/web/src/lib/dictation.ts`.

## Web UI (apps/web) conventions
- Light + dark themes (dark default). Toggle stores `dai-theme` in localStorage; a pre-paint script in layout.tsx sets `html.light|dark`.
  Tokens live in `src/app/globals.css` (`--brand-*`, `--surface-*`, `--a2-*` for Lit components). Chat styles in `src/app/chat.css`, scoped under `.dai-chat` (beats CopilotKit CSS by specificity, no `!important`).
- Tailwind v4 via `@import "tailwindcss"`; `tailwind.config.ts` is legacy and not loaded.
- Exactly one scroll container: `.dai-messages` (custom `ChatMessages`). The shell is `position: fixed` sized by `useViewportHeight` (visualViewport) for iOS Safari keyboard handling.
- A2UI tags render via `src/a2ui/tag-renderers.tsx` -> Lit components in `src/a2ui/register.ts`. Nested SVG fragments must use Lit's `svg` tag (not `html`). Host-element spacing is set in chat.css (page styles outrank `:host`).
- Agent markdown is preprocessed by `src/a2ui/preprocess.ts` (blank lines inside a2 tags, escaped `<a2-code>`), applied in `RichAssistantMessage`.
- Composer textarea must stay >= 16px (iOS zoom). Dictation `start()` must be called synchronously from the click (Safari AudioContext gesture rule).
- Browser checks: Playwright 1.58.0 matches the cached WebKit/Chromium builds (`webkit-2248`, `chromium-1208`).
