/**
 * Node.js catalog source: reads the A2UI catalog and its examples from disk.
 * Used by the LangGraph dev server (Oracle VM). The Spacefast worker build
 * swaps this module for src/spacefast/catalog-source.ts (bundled JSON).
 */

import * as fs from "fs";
import * as path from "path";
import { Catalog, CatalogConfig } from "./schema-manager";

const CATALOGS_DIR = path.join(__dirname, "..", "catalogs");
const EXAMPLES_DIR = path.join(CATALOGS_DIR, "examples");

/**
 * Reads and parses every *.json example file in the examples directory.
 */
function loadExamples(): any[] {
  if (!fs.existsSync(EXAMPLES_DIR)) return [];
  return fs
    .readdirSync(EXAMPLES_DIR)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, file), "utf-8")));
}

/**
 * Builds the custom catalog config from the JSON files on disk.
 */
export function getCatalogConfig(): CatalogConfig {
  const catalogPath = path.join(CATALOGS_DIR, "custom_catalog.json");
  const catalog: Catalog = JSON.parse(fs.readFileSync(catalogPath, "utf-8"));
  return { name: "chat-agent-custom", catalog, examples: loadExamples() };
}
