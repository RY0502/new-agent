/**
 * A2UI v0.9 Schema Manager
 * Manages catalog loading, system prompt generation, and component validation
 */

import { z } from 'zod';

/**
 * A catalog with its examples, already loaded into memory.
 * Loading is done by a runtime-specific catalog source (Node fs or bundled JSON),
 * which keeps this manager free of Node-only APIs so it also runs in workers.
 */
export interface CatalogConfig {
  name: string;
  catalog: Catalog;
  examples?: any[];
}

export interface Catalog {
  catalogId: string;
  components: Record<string, any>;
  functions: any[];
  theme: Record<string, any>;
}

export interface ComponentMessage {
  [componentName: string]: any;
}

export class A2uiSchemaManager {
  private version: string;
  private catalogs: Map<string, Catalog>;
  private examples: Map<string, any[]>;
  private selectedCatalogId: string | null;

  constructor(version: string, catalogConfigs: CatalogConfig[]) {
    this.version = version;
    this.catalogs = new Map();
    this.examples = new Map();
    this.selectedCatalogId = null;

    // Load catalogs
    for (const config of catalogConfigs) {
      this.loadCatalog(config);
    }

    // Auto-select first catalog if available
    if (this.catalogs.size > 0) {
      this.selectedCatalogId = Array.from(this.catalogs.keys())[0];
    }
  }

  /**
   * Registers a pre-loaded catalog and its examples under the catalog's id.
   */
  private loadCatalog(config: CatalogConfig): void {
    this.catalogs.set(config.catalog.catalogId, config.catalog);
    if (config.examples) {
      this.examples.set(config.catalog.catalogId, config.examples);
    }
  }

  public generateSystemPrompt(roleDescription: string): string {
    if (!this.selectedCatalogId) {
      throw new Error('No catalog selected');
    }

    const catalog = this.catalogs.get(this.selectedCatalogId);
    if (!catalog) {
      throw new Error(`Catalog ${this.selectedCatalogId} not found`);
    }

    const examples = this.examples.get(this.selectedCatalogId) || [];

    const componentDescriptions = Object.entries(catalog.components)
      .map(([name, schema]) => {
        return `- **${name}**: ${schema.description || 'No description'}`;
      })
      .join('\n');

    const exampleSection = examples.length > 0
      ? `\n\n## Examples\n\n${examples.map((ex, idx) => 
          `### Example ${idx + 1}\nUser: ${ex.user_query}\nAgent Response:\n\`\`\`json\n${JSON.stringify(ex.agent_response, null, 2)}\n\`\`\`\n`
        ).join('\n')}`
      : '';

    return `${roleDescription}

## A2UI Component Catalog (v${this.version})

You must respond using A2UI components from the catalog: ${catalog.catalogId}

### Available Components:
${componentDescriptions}

### Response Format:
Your response MUST be a JSON object with a "components" array containing component objects.

Example structure:
\`\`\`json
{
  "components": [
    {
      "ComponentName": {
        "property1": "value1",
        "property2": "value2"
      }
    }
  ]
}
\`\`\`

### Component Schemas:
${JSON.stringify(catalog.components, null, 2)}
${exampleSection}

### Critical Rules:
1. Output ONLY valid JSON matching the component schemas
2. Use the exact component names and property names from the catalog
3. Choose the most appropriate component for the user's query
4. For text responses, use the Result component
5. For lists, use the List component
6. For tabular data, use the Table component
7. For code, use the Code component with the appropriate language
8. Do NOT output markdown, plain text, or any format other than the specified JSON structure
9. Ensure all required properties are included for each component
`;
  }

  public getSelectedCatalog(): Catalog | null {
    if (!this.selectedCatalogId) return null;
    return this.catalogs.get(this.selectedCatalogId) || null;
  }

  public selectCatalog(catalogId: string): void {
    if (!this.catalogs.has(catalogId)) {
      throw new Error(`Catalog ${catalogId} not found`);
    }
    this.selectedCatalogId = catalogId;
  }

  public getCatalogIds(): string[] {
    return Array.from(this.catalogs.keys());
  }

  public validateComponent(componentMessage: ComponentMessage): { valid: boolean; errors?: string[] } {
    const catalog = this.getSelectedCatalog();
    if (!catalog) {
      return { valid: false, errors: ['No catalog selected'] };
    }

    const componentName = Object.keys(componentMessage)[0];
    const componentData = componentMessage[componentName];

    if (!catalog.components[componentName]) {
      return { 
        valid: false, 
        errors: [`Component "${componentName}" not found in catalog. Available: ${Object.keys(catalog.components).join(', ')}`] 
      };
    }

    // Basic validation - in production, use a proper JSON Schema validator
    const schema = catalog.components[componentName];
    const errors: string[] = [];

    if (schema.required) {
      for (const requiredProp of schema.required) {
        if (!(requiredProp in componentData)) {
          errors.push(`Missing required property: ${requiredProp}`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined
    };
  }
}

/**
 * Parse and validate LLM response to A2UI component parts
 */
/**
 * Escapes raw control characters (newlines, tabs) that LLMs sometimes leave inside JSON
 * string literals, and drops trailing commas before } or ].
 */
function repairJson(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      else if (ch === "\n") { out += "\\n"; continue; }
      else if (ch === "\r") { out += "\\r"; continue; }
      else if (ch === "\t") { out += "\\t"; continue; }
    } else if (ch === '"') inString = true;
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

/**
 * Returns the first balanced {...} object in the text (ignores braces inside strings).
 */
function firstBalancedObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

/**
 * Extracts the A2UI JSON object from an LLM reply, trying progressively more tolerant
 * strategies: fenced ```json block, outermost braces, first balanced object, each also
 * with light repair (raw newlines in strings, trailing commas).
 */
function extractA2uiJson(llmResponse: string): any | null {
  const text = llmResponse.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const outer = text.indexOf("{") !== -1 ? text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1) : "";
  const candidates = [fenced, outer, firstBalancedObject(fenced ?? text), firstBalancedObject(text)].filter(
    (c): c is string => !!c && c.trim().startsWith("{"),
  );
  for (const candidate of candidates) {
    for (const attempt of [candidate, repairJson(candidate)]) {
      try {
        const parsed = JSON.parse(attempt);
        if (parsed && Array.isArray(parsed.components)) return parsed;
      } catch {
        /* try the next strategy */
      }
    }
  }
  return null;
}

/**
 * Parses an LLM reply into A2UI components; falls back to a single Result with the raw text.
 */
export function parseResponseToParts(
  llmResponse: string,
  catalog: Catalog | null
): ComponentMessage[] {
  const parsed = extractA2uiJson(llmResponse);
  if (parsed) return parsed.components;
  console.warn("LLM reply was not valid A2UI JSON; rendering it as plain text");
  return [{ Result: { content: llmResponse } }];
}
