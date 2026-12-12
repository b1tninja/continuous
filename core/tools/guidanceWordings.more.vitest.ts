import { describe, expect, test } from "vitest";
import {
  containerInstallHint,
  containerUnavailableMessage,
} from "../util/containerStatus";
import { ACT_TURN_NUDGE } from "../util/turnEnd";
import { fileGlobSearchImpl } from "./implementations/globSearch";
import { grepSearchImpl } from "./implementations/grepSearch";
import { formatLint } from "./permissions/commandLint";

/**
 * More of the wordings in section 3 of
 * plans/research/agent-guidance-review-2026-11-21.md, one test per point, the
 * name starting with the point's number. Points 5-9, 11, 15, 19, 20, 22 and
 * 35-37 are in guidanceWordings.vitest.ts.
 */

describe("3.1 shared wordings", () => {
  test("#14 a command with a mistake is not run, and each finding carries its advice", () => {
    const text = formatLint([
      {
        code: "CL020",
        severity: "error",
        line: 3,
        message: "The heredoc never ends.",
        advice: "End it with a line that holds only EOF.",
      },
    ]);
    expect(text).toContain(
      "The command was not run: it has a mistake the shell would only report after running.",
    );
    expect(text).toContain(
      "- CL020 (line 3): The heredoc never ends. End it with a line that holds only EOF.",
    );
  });

  test("#14 a warning alone is not called a refusal", () => {
    const text = formatLint([
      {
        code: "CL001",
        severity: "warn",
        message: "Pattern.",
        advice: "Check it.",
      },
    ]);
    expect(text).toContain("This command has a pattern that often goes wrong.");
    expect(text).not.toContain("was not run");
  });
});

describe("3.2 IDE-only wordings produced in core", () => {
  test("#42 a glob that hit the cap says the results were cut and to refine the pattern", async () => {
    const files = Array.from({ length: 100 }, (_, i) => `f${i}.ts`);
    const ide = { getFileResults: async () => files } as any;
    const items = await fileGlobSearchImpl({ pattern: "*.ts" }, { ide } as any);
    expect(items).toHaveLength(2);
    expect(items[1].content).toContain(
      "the results above were truncated to the first 100 files",
    );
    expect(items[1].content).toContain("refine your search pattern");
  });

  test("#42 a grep with too many results says why and to refine the query", async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `./a.ts\n${i}: hit`);
    const ide = { getSearchResults: async () => lines.join("\n") } as any;
    const items = await grepSearchImpl({ query: "hit" }, { ide } as any);
    const notice = items.find((i) => i.name === "Truncation warning");
    expect(notice?.content).toMatch(
      /^The above search results were truncated because .*try refining your search query\.$/,
    );
  });

  test("#44 a missing container runtime says how to get it, that the command was not run, and the way back", () => {
    const text = containerUnavailableMessage({
      state: "not-installed",
      runtime: "docker",
    });
    expect(text).toContain("`docker` is not installed");
    expect(text).toContain(containerInstallHint("docker"));
    expect(text).toContain("continuous.terminal.shell back to default");
    expect(text).toMatch(/The command was not run\.$/);
  });

  test("#44 a daemon that is not answering says how to start it", () => {
    const text = containerUnavailableMessage({
      state: "installed-but-unusable",
      runtime: "podman",
    });
    expect(text).toContain("`podman machine start`");
    // The agent cannot start the daemon: the person is told, never a rerun
    expect(text).toContain(
      "The command was not run, and every command fails this way until the person starts it: tell them to run `podman machine start`",
    );
    expect(
      containerUnavailableMessage({ state: "ready", runtime: "docker" }),
    ).toBeUndefined();
  });
});

describe("3.3 CLI-only wordings produced in core", () => {
  test("#66 a reply that names a step and stops is told to call the tool now", () => {
    expect(ACT_TURN_NUDGE).toContain(
      "You named the next step and then stopped. Take it now: call the tool.",
    );
    expect(ACT_TURN_NUDGE).toContain("say exactly what");
  });
});
