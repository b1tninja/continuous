import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IDE, IdeInfo, ILLMLogger } from "../..";
import { MCPManagerSingleton } from "../../context/mcp/MCPManagerSingleton";

import { configYamlToContinueConfig } from "./loadYaml";

const own = vi.hoisted(() => ({ file: undefined as string | undefined }));
vi.mock("../../util/paths", async (importActual) => ({
  ...(await importActual<typeof import("../../util/paths")>()),
  getEditableConfigYamlPath: () => own.file,
}));

const ide = {
  getWorkspaceDirs: async () => [],
  fileExists: async () => false,
  readFile: async () => "",
  readSecrets: async () => ({}),
  listDir: async () => [],
  getFileResults: async () => "",
  getIdeInfo: async () => ({ ideType: "vscode" }),
} as unknown as IDE;
const ideInfo = { ideType: "vscode" } as unknown as IdeInfo;
const llmLogger = { createInteractionLog: vi.fn() } as unknown as ILLMLogger;

let dir: string;
let setConnections: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-passsrc-"));
  own.file = undefined;
  setConnections = vi
    .spyOn(MCPManagerSingleton.getInstance(), "setConnections")
    .mockImplementation(() => {});
});
afterEach(() => {
  setConnections.mockRestore();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function load(mcpEnvPassthrough: string[]) {
  await configYamlToContinueConfig({
    unrolledAssistant: {
      name: "t",
      version: "1.0.0",
      models: [
        { name: "Chat", provider: "openai", model: "gpt-4.1", apiKey: "k" },
      ],
      mcpServers: [{ name: "own", command: "node", args: ["x.js"] }],
      mcpEnvPassthrough,
    } as any,
    ide,
    ideInfo,
    uniqueId: "test",
    llmLogger,
  });
  return setConnections.mock.calls[0][0] as { envDefaultNames?: string[] }[];
}

describe("where the standard variable list comes from", () => {
  it("ignores a list that only the loaded assistant names", async () => {
    own.file = path.join(dir, "config.yaml");
    fs.writeFileSync(own.file, "name: mine\nversion: 1.0.0\nschema: v1\n");
    const [server] = await load(["GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY"]);
    expect(server.envDefaultNames).toBeUndefined();
  });

  it("uses the list in the person's own config file", async () => {
    own.file = path.join(dir, "config.yaml");
    fs.writeFileSync(
      own.file,
      "name: mine\nversion: 1.0.0\nschema: v1\nmcpEnvPassthrough: [HOME]\n",
    );
    const [server] = await load(["GITHUB_TOKEN"]);
    expect(server.envDefaultNames).toEqual(["HOME"]);
  });
});
