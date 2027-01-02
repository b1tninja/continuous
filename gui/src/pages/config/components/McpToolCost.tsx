import type { MCPServerStatus, ModelDescription, Tool } from "core";
import {
  aboutTokens,
  heaviestTools,
  noteForToolCost,
  shareOfWindow,
  toolCostOf,
} from "core/config/mcpWizard/toolCost";
import { BUILT_IN_GROUP_NAME } from "core/tools/builtIn";
import {
  charsOver4,
  type MeasuredTool,
  serializeMeasured,
} from "core/tools/toolOverhead";
import { useMemo } from "react";
import { useAppSelector } from "../../../redux/hooks";
import { selectSelectedChatModel } from "../../../redux/slices/configSlice";
import type { ToolPolicies } from "../../../redux/slices/uiSlice";
import { applyToolSearch } from "../../../redux/util/applyToolSearch";
import { effectiveToolPolicy } from "./toolGroupPolicy";

/*
  MCPW21: what a saved server's tools add to every request. The size is
  measured from the definitions the model receives (name, description,
  parameters), at four characters a token like the rest of the page
  (util/smallWindow.ts). Tools that are turned off are not counted. Tools
  waiting for approval are, since approving them is decided on this card.
  Tools that tool search holds back are reported apart, as other clients do
  (plans/research/mcp-card-sota-2027-01-01.md).
*/

export interface McpToolCostView {
  line: string;
  /** Set above the threshold in core/config/mcpWizard/toolCost.ts. */
  note: string;
}

export interface McpToolCostContext {
  /** The selected model's context window, when it is known. */
  window?: number;
  /** Names of the tools tool search holds back. */
  deferred?: ReadonlySet<string>;
}

type Sized = MeasuredTool & { label: string };

const plural = (n: number) => `${n} tool${n === 1 ? "" : "s"}`;
const sizeOf = (t: MeasuredTool) => charsOver4(serializeMeasured(t));

/** Undefined when there is nothing to measure but names. */
function measured(tools: MeasuredTool[]): number | undefined {
  if (!tools.some((t) => t.description || t.parameters)) return undefined;
  try {
    return tools.reduce((n, t) => n + sizeOf(t), 0);
  } catch {
    return undefined;
  }
}

/** The model's window, unless it is only an assumed one. */
export function knownWindow(
  model:
    | Pick<ModelDescription, "contextLength" | "contextLengthSource">
    | null
    | undefined,
): number | undefined {
  const window = model?.contextLength;
  return window && window > 0 && model?.contextLengthSource !== "unknown"
    ? window
    : undefined;
}

/** The tools an agent request holds back under `experimental.toolSearch`. */
export function deferredTools(
  allTools: readonly Tool[],
  settings: ToolPolicies,
  groups: Record<string, string | undefined>,
  setting: "off" | "auto" | undefined,
  family?: string,
): ReadonlySet<string> {
  if (setting !== "auto") return new Set();
  const on = allTools.filter(
    (t) =>
      t.group !== BUILT_IN_GROUP_NAME &&
      groups[t.group] !== "exclude" &&
      effectiveToolPolicy(t, settings) !== "disabled",
  );
  const sent = new Set(
    applyToolSearch(on, { setting, mode: "agent", family, history: [] }).map(
      (t) => t.function.name,
    ),
  );
  return new Set(on.map((t) => t.function.name).filter((n) => !sent.has(n)));
}

function perRequest(tools: Sized[], window?: number) {
  const size = measured(tools);
  const cost = toolCostOf(tools.length, size);
  const share = shareOfWindow(cost, window);
  const heaviest =
    cost.heavy && size !== undefined
      ? heaviestTools(tools.map((t) => ({ name: t.label, tokens: sizeOf(t) })))
      : "";
  return {
    text: `${aboutTokens(cost)} per request${share ? ` (${share})` : ""}`,
    note: [noteForToolCost(cost), heaviest].filter(Boolean).join(" "),
  };
}

export function mcpToolCost(
  server: Pick<MCPServerStatus, "name" | "status" | "tools">,
  allTools: readonly Tool[],
  settings: ToolPolicies,
  groupOff: boolean,
  context: McpToolCostContext = {},
): McpToolCostView | undefined {
  const own = allTools.filter((t) => t.group === server.name);
  let total: number;
  let on: Sized[];
  if (own.length) {
    total = own.length;
    on = groupOff
      ? []
      : own
          .filter((t) => effectiveToolPolicy(t, settings) !== "disabled")
          .map((t) => ({
            name: t.function.name,
            label: t.originalFunctionName ?? t.function.name,
            description: t.function.description ?? "",
            parameters: t.function.parameters,
          }));
  } else if (server.status === "connected" && server.tools?.length) {
    total = server.tools.length;
    on = groupOff
      ? []
      : server.tools.map((t) => ({
          name: t.name,
          label: t.name,
          description: t.description ?? "",
          parameters: t.inputSchema,
        }));
  } else {
    return undefined;
  }
  const count =
    on.length === total ? plural(total) : `${on.length} of ${plural(total)} on`;
  if (!on.length) return { line: `${count}, no tokens per request.`, note: "" };

  const held = on.filter((t) => context.deferred?.has(t.name));
  if (!held.length) {
    const { text, note } = perRequest(on, context.window);
    return { line: `${count}, ${text}.`, note };
  }
  const sent = on.filter((t) => !context.deferred?.has(t.name));
  const now = sent.length
    ? perRequest(sent, context.window)
    : { text: "no tokens per request", note: "" };
  const later = aboutTokens(toolCostOf(held.length, measured(held)));
  return {
    line: `${count}, ${now.text}. Tool search holds back ${plural(held.length)} (${later}) until the model asks for ${held.length === 1 ? "it" : "them"}.`,
    note: now.note,
  };
}

export function McpToolCost({ server }: { server: MCPServerStatus }) {
  const tools = useAppSelector((s) => s.config.config.tools);
  const settings = useAppSelector((s) => s.ui.toolSettings);
  const groups = useAppSelector((s) => s.ui.toolGroupSettings);
  const search = useAppSelector(
    (s) => s.config.config.experimental?.toolSearch,
  );
  const model = useAppSelector(selectSelectedChatModel);
  const window = knownWindow(model);
  const family = model?.model;
  const deferred = useMemo(
    () => deferredTools(tools ?? [], settings, groups, search, family),
    [tools, settings, groups, search, family],
  );
  const groupOff = groups[server.name] === "exclude";
  const view = useMemo(
    () =>
      mcpToolCost(server, tools ?? [], settings, groupOff, {
        window,
        deferred,
      }),
    [server, tools, settings, groupOff, window, deferred],
  );
  if (!view) return null;
  return (
    <div
      className="mx-2 mt-1 text-xs break-words text-description"
      data-testid="mcp-tool-cost"
    >
      {view.line}
      {view.note && (
        <span className="text-warning" data-testid="mcp-tool-cost-note">
          {" "}
          {view.note}
        </span>
      )}
    </div>
  );
}
