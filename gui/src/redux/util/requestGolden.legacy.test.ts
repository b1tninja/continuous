import { staticHashes } from "core/llm/promptSegments";
import { sha256Hex } from "core/util/secretScan/sha256";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import type { RootState } from "../store";
import { buildChatRequest } from "./buildChatRequest";
import { describeChatRequest } from "./describeChatRequest";
import { IDE_SCENARIOS } from "./segmentScenarios";

/**
 * The rollback switch (`environment.detail: off`,
 * `CONTINUOUS_ENV_DISCLOSURE=legacy`): core answers that the environment
 * disclosure is off and the webview builds its requests as before it. The
 * two files compared here are copies of main's requestGolden.json and
 * segmentGolden.json from before the disclosure (9d4b6521a), not
 * regenerated: every scenario, with its saved environment still in the
 * session, must hash to main's bytes. `LEGACY_GOLDEN_OUT=<dir>` writes what
 * this run computed, to diff against those files.
 */
const OFF = "CONTINUOUS_ENV_DISCLOSURE=legacy";

function off(state: RootState): RootState {
  return { ...state, session: { ...state.session, environmentOff: OFF } };
}

function requestJson(name: string): string {
  const request = buildChatRequest(off(IDE_SCENARIOS[name]()));
  return JSON.stringify({
    messages: request.messages,
    tools: request.completionOptions.tools ?? null,
    taskList: request.taskListMessage ?? null,
  });
}

const read = (file: string) =>
  JSON.parse(readFileSync(join(__dirname, file), "utf8"));

describe("with the disclosure off, IDE requests are main's bytes", () => {
  const requests = Object.fromEntries(
    Object.keys(IDE_SCENARIOS).map((n) => [n, sha256Hex(requestJson(n))]),
  );
  const segments = Object.fromEntries(
    Object.entries(IDE_SCENARIOS).map(([n, build]) => [
      n,
      staticHashes(describeChatRequest(off(build()))),
    ]),
  );
  const out = process.env.LEGACY_GOLDEN_OUT;
  if (out) {
    const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
    writeFileSync(join(out, "gui-requestGolden.json"), json(requests));
    writeFileSync(join(out, "gui-segmentGolden.json"), json(segments));
  }

  it("every scenario's request hashes as on main", () => {
    expect(requests).toEqual(read("requestGolden.legacy.json"));
  });

  it("every scenario's static segments hash as on main", () => {
    expect(segments).toEqual(read("segmentGolden.legacy.json"));
  });

  it("the scenarios do carry an environment, which the switch leaves unused", () => {
    const state = IDE_SCENARIOS["ide-agent-claude"]();
    expect(state.session.environment?.strings).toBeDefined();
    expect(requestJson("ide-agent-claude")).not.toContain(
      state.session.environment!.strings!.systemLine,
    );
  });
});
