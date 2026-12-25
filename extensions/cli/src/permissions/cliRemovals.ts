import { levelOfCall } from "core/tools/permissions/approval.js";
import {
  removalLines,
  removalNote,
  removedProtections,
} from "core/tools/permissions/removals.js";
import { executionShell } from "core/util/shell.js";

import { toCoreCall } from "./coreRules.js";
import { approvalExtras, effectiveLevels } from "./policyLevels.js";
import type { PermissionMode } from "./types.js";

/**
 * What the levels and switches in force remove for this call, for its prompt
 * (ROADMAP B88): one line, and the whole list behind the detail key.
 * Undefined when nothing is removed.
 */
export function removalsOfCliCall(
  call: {
    name: string;
    arguments: Record<string, unknown>;
    readonly?: boolean;
  },
  mode: PermissionMode | undefined,
): { note: string; lines: string[] } | undefined {
  const levels = effectiveLevels(mode ?? "normal");
  const core = toCoreCall(call.name, call.arguments);
  const area = levelOfCall(
    { levels },
    core?.toolName ?? call.name,
    { readonly: !!call.readonly },
    {
      parsedArgs: core?.parsedArgs ?? call.arguments,
      cwd: process.cwd(),
      shell: executionShell().kind,
    },
  )?.area;
  const removals = removedProtections(
    levels,
    approvalExtras(mode).builtin,
    area ? [area] : [],
  );
  const note = removalNote(removals);
  return note ? { note, lines: removalLines(removals) } : undefined;
}
