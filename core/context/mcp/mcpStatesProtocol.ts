import type { FromCoreProtocol, ToCoreProtocol } from "../../protocol";
import type { IMessenger } from "../../protocol/messenger";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import { mcpShownStatesForWebview } from "./mcpStatusForWebview";

/**
 * Each MCP server's state of now, for the server list, beside the config: a
 * drop inside the grace reloads nothing, and the list still has to say it.
 * Sent on every state change (`mcp/states`) and answered when asked
 * (`mcp/getStates`), scrubbed both ways.
 */
export function serveMcpStates(
  messenger: IMessenger<ToCoreProtocol, FromCoreProtocol>,
) {
  const states = () =>
    mcpShownStatesForWebview(MCPManagerSingleton.getInstance());
  MCPManagerSingleton.getInstance().onStatesChanged = () => {
    void messenger.send("mcp/states", states());
  };
  messenger.on("mcp/getStates", async () => states());
}
