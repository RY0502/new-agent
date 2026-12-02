#!/usr/bin/env node
/**
 * Bundles the agent into a single, Node-free worker for Spacefast Functions.
 *
 * Output: dist-spacefast/handler.js + sf.json (+ .env.server when present, which
 * `sf publish` syncs into the Space's secret variables and never uploads).
 * The output directory is not wiped, so the CLI's Space link state survives rebuilds.
 *
 * Usage: node scripts/build-spacefast.mjs
 */
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "dist-spacefast");
const MAX_BUNDLE_BYTES = 24 * 1024 * 1024;

/**
 * Exact-match module swaps: Node-only entry points -> worker-safe equivalents.
 */
const REDIRECTS = [
  { filter: /^(node:)?async_hooks$/, path: join(ROOT, "src/spacefast/async-hooks-shim.ts") },
  { filter: /^\.\/a2ui\/catalog-source(\.js)?$/, path: join(ROOT, "src/spacefast/catalog-source.ts") },
];

/**
 * esbuild plugin applying REDIRECTS (exact-match import specifier -> replacement file).
 */
const workerRedirects = {
  name: "worker-redirects",
  setup(b) {
    for (const r of REDIRECTS) b.onResolve({ filter: r.filter }, () => ({ path: r.path }));
  },
};

/**
 * Copies a file into the output directory when it exists.
 */
function copyIfPresent(from, name) {
  if (existsSync(from)) copyFileSync(from, join(OUT_DIR, name));
}

mkdirSync(OUT_DIR, { recursive: true });
await build({
  entryPoints: [join(ROOT, "src/spacefast/handler.ts")],
  outfile: join(OUT_DIR, "handler.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  conditions: ["workerd", "worker", "browser"],
  target: "es2022",
  minify: true,
  legalComments: "none",
  banner: { js: "globalThis.process??={env:{}};globalThis.process.env??={};" },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [workerRedirects],
  logLevel: "warning",
});
copyIfPresent(join(ROOT, "spacefast/sf.jsonc"), "sf.jsonc");
copyIfPresent(join(ROOT, ".env.server"), ".env.server");

const size = statSync(join(OUT_DIR, "handler.js")).size;
console.log(`Built ${OUT_DIR}/handler.js (${(size / 1024 / 1024).toFixed(2)} MiB)`);
if (size > MAX_BUNDLE_BYTES) {
  console.error("Bundle exceeds the 24 MiB Spacefast Functions limit");
  process.exit(1);
}
