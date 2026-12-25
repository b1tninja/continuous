import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  loadMarkdownRules,
  SUPPORTED_AGENT_FILES,
} from "core/config/markdown/loadMarkdownRules.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AGENT_FILES } from "./instructionFiles.js";

// The real implementation, not the shared mock
vi.unmock("./systemMessage.js");
const { constructSystemMessage } = await import("./systemMessage.js");

vi.mock("./services/ServiceContainer.js", () => ({
  serviceContainer: {
    get: vi.fn().mockResolvedValue({ config: { rules: [] } }),
    set: vi.fn(),
  },
}));

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cn-names-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The IDE's loader over one workspace folder that holds `names`. */
async function ideAgentFile(names: string[]) {
  const ide: any = {
    getWorkspaceDirs: async () => ["file:///w"],
    fileExists: async (uri: string) =>
      names.some((n) => uri === `file:///w/${n}`),
    readFile: async (uri: string) => `body of ${uri.split("/").pop()}`,
    listDir: async () => [],
    getIdeSettings: async () => ({}),
    getIdeInfo: async () => ({ ideType: "vscode" }),
  };
  const { rules } = await loadMarkdownRules(ide);
  return rules.find((r) => r.source === "agentFile")?.rule;
}

describe("instruction file names (L14)", () => {
  it("are one list, in the documented order", () => {
    expect(AGENT_FILES).toEqual([
      "AGENTS.md",
      "AGENT.md",
      "CLAUDE.md",
      "CODEX.md",
    ]);
    expect(SUPPORTED_AGENT_FILES).toBe(AGENT_FILES);
  });

  it("are picked in the same order by the IDE and the CLI", async () => {
    for (let i = 0; i < AGENT_FILES.length; i++) {
      // This name and every one after it: this one must win on both
      const present = AGENT_FILES.slice(i);
      for (const name of AGENT_FILES) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
      for (const name of present) {
        fs.writeFileSync(path.join(dir, name), `body of ${name}`);
      }

      expect(await ideAgentFile(present)).toBe(`body of ${AGENT_FILES[i]}`);
      const message = await constructSystemMessage("normal");
      expect(message).toContain(`body of ${AGENT_FILES[i]}`);
      for (const later of present.slice(1)) {
        expect(message).not.toContain(`body of ${later}`);
      }
    }
  });
});
