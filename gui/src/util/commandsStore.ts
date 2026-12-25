import type { CommandSummary } from "core/util/commandSummary";
import { useSyncExternalStore } from "react";
import type { IIdeMessenger } from "../context/IdeMessenger";

/**
 * The commands of this window as core last listed them. Core pushes
 * `commands/changed` when one starts, ends or moves to the background, and the
 * open list asks again every two seconds for the last lines of output; nothing
 * else polls.
 */
let list: CommandSummary[] = [];
const subscribers = new Set<() => void>();

function same(a: readonly CommandSummary[], b: readonly CommandSummary[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function refreshCommands(
  ideMessenger: Pick<IIdeMessenger, "request">,
): Promise<void> {
  try {
    const result = await ideMessenger.request("commands/list", undefined);
    if (result.status !== "success") return;
    if (same(list, result.content)) return;
    list = result.content;
    subscribers.forEach((s) => s());
  } catch {
    // The list stays as it was; the next change asks again
  }
}

function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function useAllCommands(): readonly CommandSummary[] {
  return useSyncExternalStore(
    subscribe,
    () => list,
    () => list,
  );
}

/** For tests. */
export function setCommandsForTests(next: CommandSummary[]): void {
  list = next;
  subscribers.forEach((s) => s());
}
