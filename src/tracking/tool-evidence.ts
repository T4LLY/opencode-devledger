import type { ToolCatalog } from "@t4lly/opencode-version-adapter";
import type { Category, Fields } from "../schema/record.js";
import { toolCategory, toolClassification } from "../normalizer/events.js";

/** Cache only an observed catalog snapshot; an unknown ID is never inferred to be MCP. */
export class ToolEvidence {
  private expires = 0;
  private namespaces = new Map<string,string>();
  constructor(private readonly catalog?: ToolCatalog) {}
  async namespace(id: string): Promise<string | undefined> {
    if (!this.catalog) return undefined;
    if (Date.now() >= this.expires) {
      this.namespaces.clear();
      try { this.namespaces = new Map((await this.catalog.mcpTools()).map(t => [t.id,t.namespace])); }
      catch { /* an unavailable catalog is not negative evidence */ }
      this.expires = Date.now() + 5000;
    }
    return this.namespaces.get(id);
  }
}
export function classification(name: string, namespace?: string): { category: Category; fields: Fields } {
  if (namespace !== undefined) return { category:"MCP", fields:{ "MCP namespace":namespace, "Tool classification basis":"exact tool catalog ID and MCP namespace match (observed catalog snapshot)" } };
  return { category:toolCategory(name), fields:toolClassification(name) };
}
