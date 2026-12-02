/**
 * Worker catalog source: the catalog and examples are bundled as JSON modules,
 * because workers have no filesystem. Swapped in for src/a2ui/catalog-source.ts
 * by scripts/build-spacefast.mjs.
 */

import { Catalog, CatalogConfig } from "../a2ui/schema-manager";
import customCatalog from "../catalogs/custom_catalog.json";
import codeExample from "../catalogs/examples/code_example.json";
import listExample from "../catalogs/examples/list_example.json";
import resultExample from "../catalogs/examples/result_example.json";
import tableExample from "../catalogs/examples/table_example.json";

/**
 * Builds the custom catalog config from the bundled JSON modules.
 */
export function getCatalogConfig(): CatalogConfig {
  return {
    name: "chat-agent-custom",
    catalog: customCatalog as unknown as Catalog,
    examples: [codeExample, listExample, resultExample, tableExample],
  };
}
