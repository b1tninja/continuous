import { ConfigResult } from "@continuedev/config-yaml";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ContinueConfig, IDE } from "../index.js";
import {
  ProfileLifecycleManager,
  TOOL_CHECK_RELOAD_GRACE_MS,
} from "./ProfileLifecycleManager";
import type { IProfileLoader } from "./profile/IProfileLoader";

/** A loader whose every load waits until the test lets it finish. */
function heldLoader() {
  const loads: Array<(r: ConfigResult<ContinueConfig>) => void> = [];
  const loader: IProfileLoader = {
    description: {
      id: "local",
      title: "Local",
      fullSlug: {} as never,
      iconUrl: "",
      errors: undefined,
      uri: "",
    },
    doLoadConfig: () =>
      new Promise<ConfigResult<ContinueConfig>>((resolve) => {
        loads.push(resolve);
      }),
    setIsActive: () => {},
  };
  const finish = (index: number, name: string) =>
    loads[index]({
      config: { name, contextProviders: [], tools: [] } as never,
      errors: [],
      configLoadInterrupted: false,
    });
  return { loader, loads, finish };
}

/** The name the held loader gave the config */
const nameOf = (r: ConfigResult<ContinueConfig> | undefined) =>
  (r?.config as unknown as { name?: string } | undefined)?.name;

/** Whether `p` settles within `ms` of fake time. */
async function settlesWithin<T>(p: Promise<T>, ms: number) {
  let value: T | undefined;
  let settled = false;
  void p.then((v) => {
    value = v;
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return { settled, value };
}

describe("core.ts checks and runs tool calls against configForToolCheck", () => {
  const source = readFileSync(path.resolve(__dirname, "..", "core.ts"), "utf8");
  const body = (marker: string) => {
    const start = source.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    return source.slice(start, start + 2500);
  };
  it.each([
    ['"tools/evaluatePolicy",'],
    ['"tools/preprocessArgs",'],
    ['on("tools/autoReview"'],
    ["private async handleToolCall("],
  ])("%s does not wait for a whole reload", (marker) => {
    const text = body(marker);
    expect(text).toContain("this.configHandler.loadConfigForToolCheck()");
    expect(text).not.toContain("this.configHandler.loadConfig()");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the config a tool call is checked against", () => {
  it("does not wait for a reload in flight past the grace: the last loaded config answers", async () => {
    vi.useFakeTimers();
    const { loader, loads, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);

    const first = manager.loadConfig([]);
    finish(0, "before");
    expect(nameOf(await first)).toBe("before");

    // A reload starts (an MCP server changed its tools) and does not finish
    void manager.reloadConfig([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toHaveLength(2);

    // The plain load waits for the reload, however long it takes
    const plain = await settlesWithin(manager.loadConfig([]), 600_000);
    expect(plain.settled).toBe(false);

    // The tool check waits the grace at most, then uses what was loaded before
    const check = await settlesWithin(
      manager.configForToolCheck([]),
      TOOL_CHECK_RELOAD_GRACE_MS + 1,
    );
    expect(check.settled).toBe(true);
    expect(nameOf(check.value?.result)).toBe("before");
    expect(check.value?.reloadPending).toBe(true);

    finish(1, "after");
    await vi.advanceTimersByTimeAsync(0);
    const fresh = await manager.configForToolCheck([]);
    expect(nameOf(fresh.result)).toBe("after");
    expect(fresh.reloadPending).toBe(false);
  });

  it("uses a reload that finishes within the grace, so a rule saved a moment ago applies", async () => {
    vi.useFakeTimers();
    const { loader, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);
    const first = manager.loadConfig([]);
    finish(0, "before");
    await first;

    void manager.reloadConfig([]);
    await vi.advanceTimersByTimeAsync(0);
    const check = manager.configForToolCheck([]);
    await vi.advanceTimersByTimeAsync(100);
    finish(1, "after");
    const { settled, value } = await settlesWithin(check, 0);
    expect(settled).toBe(true);
    expect(nameOf(value?.result)).toBe("after");
  });

  it("does not wait at all for a reload an MCP server's change started", async () => {
    vi.useFakeTimers();
    const { loader, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);
    const first = manager.loadConfig([]);
    finish(0, "before");
    await first;

    void manager.reloadConfig([], { toolCheckGraceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const check = await settlesWithin(manager.configForToolCheck([]), 0);
    expect(check.settled).toBe(true);
    expect(nameOf(check.value?.result)).toBe("before");
  });

  it("a model request skips only an MCP reload; any other reload is waited for in full", async () => {
    vi.useFakeTimers();
    const { loader, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);
    const first = manager.loadConfig([]);
    finish(0, "before");
    await first;

    void manager.reloadConfig([], { toolCheckGraceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const mcp = await settlesWithin(
      manager.configForToolCheck([], { onlySkipMcpReloads: true }),
      0,
    );
    expect(nameOf(mcp.value?.result)).toBe("before");
    finish(1, "mcp");
    await vi.advanceTimersByTimeAsync(0);

    // A settings change (a new model, a rule): the request waits for it
    void manager.reloadConfig([]);
    await vi.advanceTimersByTimeAsync(0);
    const request = settlesWithin(
      manager.configForToolCheck([], { onlySkipMcpReloads: true }),
      60_000,
    );
    expect((await request).settled).toBe(false);
    finish(2, "settings");
    await vi.advanceTimersByTimeAsync(0);
    expect(
      nameOf(
        (await manager.configForToolCheck([], { onlySkipMcpReloads: true }))
          .result,
      ),
    ).toBe("settings");
  });

  it("waits for the first load: there is no earlier config to check against", async () => {
    vi.useFakeTimers();
    const { loader, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);
    const check = settlesWithin(manager.configForToolCheck([]), 60_000);
    expect((await check).settled).toBe(false);
    finish(0, "first");
    await vi.advanceTimersByTimeAsync(0);
    expect(nameOf((await manager.configForToolCheck([])).result)).toBe("first");
  });

  it("an older reload that finishes last does not replace a newer one", async () => {
    vi.useFakeTimers();
    const { loader, finish } = heldLoader();
    const manager = new ProfileLifecycleManager(loader, {} as IDE);
    const first = manager.loadConfig([]);
    finish(0, "first");
    await first;

    void manager.reloadConfig([]);
    await vi.advanceTimersByTimeAsync(0);
    void manager.reloadConfig([]);
    await vi.advanceTimersByTimeAsync(0);
    finish(2, "newest");
    await vi.advanceTimersByTimeAsync(0);
    finish(1, "older");
    await vi.advanceTimersByTimeAsync(0);
    expect(nameOf(await manager.loadConfig([]))).toBe("newest");
    expect(nameOf((await manager.configForToolCheck([])).result)).toBe(
      "newest",
    );
  });
});
