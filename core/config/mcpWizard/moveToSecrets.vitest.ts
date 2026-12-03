import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  findPlaintextSecrets,
  moveServerSecretsToStore,
} from "./editMcpServers";
import { listMcpServers } from "./manageMcpServers";

const TOKEN = "ghp_" + "M0v3T0S3cr3t".repeat(3);
const HEADER = "sk-" + "H34d3rV4lu3".repeat(3);

const CONFIG = `# my own settings
name: test
version: 1.0.0
schema: v1
mcpServers:
  # keep this comment
  - name: inline
    command: node
    args: [server.js, --token, ${TOKEN}]
    env:
      API_KEY: ${TOKEN}
      LOG_LEVEL: debug
  - name: remote
    url: https://docs.example.com/mcp
    requestOptions:
      headers:
        Authorization: Bearer ${HEADER}
        X-Team: blue
  - name: clean
    command: node
    args: [ok.js]
    env:
      GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
`;

let dir: string;
let configPath: string;
let continueDir: string;
let written: Record<string, string>;
let failWrites = false;

const secrets = () => ({
  ide: {
    readSecrets: async (names: string[]) =>
      Object.fromEntries(
        names.filter((n) => n in written).map((n) => [n, written[n]]),
      ),
    writeSecrets: async (s: Record<string, string>) => {
      if (failWrites) throw new Error("no store");
      Object.assign(written, s);
    },
  },
  storage: "secure" as const,
  continueDir,
});

const find = (name: string) => {
  const s = listMcpServers({ configPath }).servers.find((x) => x.name === name);
  if (!s) throw new Error(`no ${name}`);
  return s;
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-secrets-"));
  continueDir = path.join(dir, "global");
  fs.mkdirSync(continueDir);
  configPath = path.join(continueDir, "config.yaml");
  fs.writeFileSync(configPath, CONFIG);
  written = {};
  failWrites = false;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("findPlaintextSecrets", () => {
  it("names where a credential is written and never returns a value", () => {
    const sites = findPlaintextSecrets(find("inline").entry);
    expect(sites.map((s) => `${s.where}:${s.key}`).sort()).toEqual([
      "args:token",
      "env:API_KEY",
    ]);
    expect(JSON.stringify(sites)).not.toContain(TOKEN);
    expect(findPlaintextSecrets(find("remote").entry)).toEqual([
      { where: "headers", key: "Authorization" },
    ]);
  });

  it("finds nothing in an entry that already uses references", () => {
    expect(findPlaintextSecrets(find("clean").entry)).toEqual([]);
  });
});

describe("moveServerSecretsToStore", () => {
  it("stores each credential, writes references and keeps comments and the others", async () => {
    const r = await moveServerSecretsToStore(find("inline"), secrets());
    expect(r.ok).toBe(true);
    const text = fs.readFileSync(configPath, "utf8");
    expect(text).not.toContain(TOKEN);
    expect(text).toContain("# keep this comment");
    expect(text).toContain("# my own settings");
    expect(text).toMatch(/\$\{\{ secrets\.\w+ \}\}/);
    expect(text).toContain("LOG_LEVEL: debug");
    // The other servers are untouched, and the header one still holds its own
    expect(text).toContain(HEADER);
    expect(Object.values(written)).toContain(TOKEN);
    expect(findPlaintextSecrets(find("inline").entry)).toEqual([]);
    expect(listMcpServers({ configPath }).servers).toHaveLength(3);
  });

  it("keeps the scheme of a header and does not echo the value", async () => {
    const r = await moveServerSecretsToStore(find("remote"), secrets());
    expect(r.ok).toBe(true);
    const text = fs.readFileSync(configPath, "utf8");
    expect(text).toMatch(/Authorization: Bearer \$\{\{ secrets\.\w+ \}\}/);
    expect(text).not.toContain(HEADER);
    expect(JSON.stringify(r)).not.toContain(HEADER);
  });

  it("writes nothing when a secret cannot be stored", async () => {
    failWrites = true;
    const r = await moveServerSecretsToStore(find("inline"), secrets());
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("secret");
      expect(r.error).not.toContain(TOKEN);
    }
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
  });

  it("says so when there is nothing to move", async () => {
    const r = await moveServerSecretsToStore(find("clean"), secrets());
    expect(r).toMatchObject({ ok: false, reason: "nothing" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
  });
});
