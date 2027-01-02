import type { AssistantUnrolled as AssistantConfig } from "@continuedev/config-yaml";
import { MockRevisionServer } from "core/context/mcp/mockMcpRevisionServer.js";
import { mcpToolResultText } from "core/tools/mcpToolResult.js";
import { afterEach, describe, expect, it } from "vitest";

import { MCPService } from "./MCPService.js";

/* structuredContent is checked against the tool's outputSchema (TR28). */

describe("structured content of an MCP result", () => {
  let mock: MockRevisionServer;
  let service: MCPService;

  afterEach(async () => {
    await service.shutdownConnections();
    await mock.stop();
  });

  it.each(["legacy", "modern"] as const)(
    "comes with a notice when it breaks the schema (%s server)",
    async (mode) => {
      mock = new MockRevisionServer({ mode, toolCount: 2, pageSize: 1 });
      const tools = mock.tools().map((t) => ({
        ...t,
        outputSchema: {
          type: "object",
          properties: { count: { type: "integer" } },
        },
      }));
      mock.tools = () => tools;
      await mock.start();
      service = new MCPService();
      (service as any).refreshPins = async () => {};
      (service as any).recordPins = async () => {};
      await service.initialize(
        {
          name: "t",
          version: "1.0.0",
          mcpServers: [{ name: "out", type: "streamable-http", url: mock.url }],
        } as unknown as AssistantConfig,
        true,
        false,
      );

      for (const name of ["tool_0", "tool_1"]) {
        const content = [{ type: "text", text: "done" }];
        mock.callResult = { content, structuredContent: { count: "x" } };
        const bad = mcpToolResultText(await service.runTool(name, {}, "out"));
        expect(bad).toMatch(/^Note: the tool ran, but .*output schema/);
        expect(bad.endsWith('\n\ndone\n\n{\n  "count": "x"\n}')).toBe(true);

        mock.callResult = { content, structuredContent: { count: 3 } };
        const good = mcpToolResultText(await service.runTool(name, {}, "out"));
        expect(good).toBe('done\n\n{\n  "count": 3\n}');
      }
    },
  );
});
