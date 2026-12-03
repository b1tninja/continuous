import { describe, expect, it, vi } from "vitest";

vi.mock("../util/logger.js", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  attachListChangeHandlers,
  loadList,
  serialized,
  type ListTarget,
} from "./mcpListRefresh.js";

function target(): ListTarget {
  return { config: { name: "srv" }, tools: [], prompts: [], warnings: [] };
}

function clientListing(tools: unknown[], prompts: unknown[] = []) {
  return {
    listTools: vi.fn(async () => ({ tools })),
    listPrompts: vi.fn(async () => ({ prompts })),
  };
}

describe("loadList", () => {
  it("reads the tool list into the connection", async () => {
    const t = target();
    const client = clientListing([{ name: "a" }, { name: "b" }]);
    await loadList("tools", t, (op) => op(client as never));
    expect(t.tools.map((x) => x.name)).toEqual(["a", "b"]);
    expect(t.warnings).toEqual([]);
  });

  it("reads the prompt list into the connection", async () => {
    const t = target();
    const client = clientListing([], [{ name: "p" }]);
    await loadList("prompts", t, (op) => op(client as never));
    expect(t.prompts.map((x) => x.name)).toEqual(["p"]);
  });

  it("keeps the old list and warns when the read fails", async () => {
    const t = target();
    t.tools = [{ name: "old" }];
    await loadList(
      "tools",
      t,
      async () => {
        throw new Error("nope");
      },
      "reload",
    );
    expect(t.tools).toEqual([{ name: "old" }]);
    expect(t.warnings).toEqual(["Failed to reload tools: nope"]);
  });

  it("says load, not reload, at connect", async () => {
    const t = target();
    await loadList("prompts", t, async () => {
      throw new Error("x");
    });
    expect(t.warnings).toEqual(["Failed to load prompts: x"]);
  });
});

describe("serialized", () => {
  it("never runs two at once and ends on the latest request", async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    let release!: () => void;
    const gate = () => new Promise<void>((r) => (release = r));
    const run = serialized(async () => {
      runs++;
      active++;
      maxActive = Math.max(maxActive, active);
      await gate();
      active--;
    });
    const first = run();
    const second = run();
    const third = run();
    await Promise.resolve();
    expect(runs).toBe(1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    // The burst collapsed into one more run
    expect(runs).toBe(2);
    release();
    await Promise.all([first, second, third]);
    expect(runs).toBe(2);
    expect(maxActive).toBe(1);
  });

  it("runs again after it finished, even after a failure", async () => {
    let runs = 0;
    const run = serialized(async () => {
      runs++;
      if (runs === 1) throw new Error("first fails");
    });
    await expect(run()).rejects.toThrow("first fails");
    await run();
    expect(runs).toBe(2);
  });
});

describe("attachListChangeHandlers", () => {
  it("leaves a client without notification support alone", () => {
    expect(() =>
      attachListChangeHandlers({}, { onTools: vi.fn(), onPrompts: vi.fn() }),
    ).not.toThrow();
  });

  it("registers a handler for each of tools and prompts", async () => {
    const handlers = new Map<string, () => Promise<void>>();
    const client = {
      setNotificationHandler: vi.fn((schema: any, fn: () => Promise<void>) => {
        // The schema's method literal names the notification
        const method = schema.shape.method.value as string;
        handlers.set(method, fn);
      }),
    };
    const onTools = vi.fn(async () => {});
    const onPrompts = vi.fn(async () => {});
    attachListChangeHandlers(client, { onTools, onPrompts });

    expect([...handlers.keys()].sort()).toEqual([
      "notifications/prompts/list_changed",
      "notifications/tools/list_changed",
    ]);
    await handlers.get("notifications/tools/list_changed")!();
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onPrompts).not.toHaveBeenCalled();
    await handlers.get("notifications/prompts/list_changed")!();
    expect(onPrompts).toHaveBeenCalledTimes(1);
  });

  it("does not raise a failing handler into the transport", async () => {
    let handler!: () => Promise<void>;
    const client = {
      setNotificationHandler: vi.fn((_s: any, fn: () => Promise<void>) => {
        handler ??= fn;
      }),
    };
    attachListChangeHandlers(client, {
      onTools: async () => {
        throw new Error("bad");
      },
      onPrompts: async () => {},
    });
    await expect(handler()).resolves.toBeUndefined();
  });
});
