import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mcpStatusForWebview } from "../../context/mcp/mcpStatusForWebview";
import { setMaskSecretsSource } from "../../tools/permissions/maskSecrets";
import { readSecretFromEnvFile } from "../../util/secretsFile";

import {
  findPlaintextSecrets,
  moveServerSecretsToStore,
} from "./editMcpServers";
import { listMcpServers } from "./manageMcpServers";
import { rollBack } from "./moveSecretsChecks";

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

  it("leaves out settings that only have a credential-like name", () => {
    expect(
      findPlaintextSecrets({
        name: "aws",
        command: "node",
        args: [
          "--auth",
          "oauth",
          "--auth-mode",
          "none",
          "--max-tokens=100",
          "--key-file",
          "/etc/k.pem",
          "--no-auth",
          "server",
        ],
        env: {
          AWS_REGION: "us-east-1",
          AWS_PROFILE: "default",
          OPENAI_BASE_URL: "https://llm.example.com/v1",
          GOOGLE_APPLICATION_CREDENTIALS: "/home/me/key.json",
          SESSION_DIR: "/tmp/s",
        },
      }),
    ).toEqual([]);
  });

  it("finds credentials under their usual names", () => {
    const value = "Zq8vT2mK9pL4xW7n";
    const env = {
      GITHUB_PERSONAL_ACCESS_TOKEN: value,
      AWS_SECRET_ACCESS_KEY: value,
      DB_PASSWORD: "hunter2",
      BRAVE_API_KEY: value,
      NOTION_TOKEN: value,
      SLACK_PAT: value,
      DATABASE_URL: "postgres://me:s3cretpw@db.internal/app",
    };
    expect(
      findPlaintextSecrets({ name: "x", command: "node", env }).map(
        (s) => s.key,
      ),
    ).toEqual(Object.keys(env));
    const headers = {
      Authorization: `Bearer ${value}`,
      "X-Api-Key": value,
      Cookie: `sid=${value}`,
    };
    expect(
      findPlaintextSecrets({
        name: "x",
        url: "https://h.example.com/mcp",
        apiKey: value,
        oauth: { clientSecret: value },
        requestOptions: { headers },
      }).map((s) => s.key),
    ).toEqual([...Object.keys(headers), "API_KEY", "CLIENT_SECRET"]);
    expect(
      findPlaintextSecrets({
        name: "x",
        command: "node",
        args: ["--access-token", value, `--api-key=${value}`],
      }),
    ).toEqual([
      { where: "args", key: "access-token" },
      { where: "args", key: "api-key" },
    ]);
  });

  it("finds nothing in an entry that already uses references", () => {
    expect(findPlaintextSecrets(find("clean").entry)).toEqual([]);
  });

  describe.each([true, false])("with display masking %s", (on) => {
    const value = "Zq8vT2mK9pL4xW7n";
    beforeEach(() => setMaskSecretsSource(() => on));
    afterEach(() => setMaskSecretsSource(() => true));
    const keys = (entry: Record<string, unknown>) =>
      findPlaintextSecrets({ name: "x", ...entry }).map(
        (s) => `${s.where}:${s.key}`,
      );

    it("finds the same credentials", () => {
      const env = {
        Authorization: `Bearer ${value}`,
        PASSWORD: "letmein",
        REDIS: "redis://:Xk29fjQpw@localhost:6379",
        DSN: "host=db user=me password=Xk29fjQpw",
        OPENAPI_MCP_HEADERS: `{"Authorization": "Bearer ${value}", "Notion-Version": "2025-09-03"}`,
        X: "tvly-" + "dev-" + value + value,
        Y: "fc-" + "3f9a1c7e5b2d8046a1e3c5f7092b4d6e",
      };
      expect(keys({ command: "node", env })).toEqual(
        Object.keys(env).map((k) => `env:${k}`),
      );
      expect(
        keys({
          command: "node",
          args: [
            "--pwd",
            value,
            "--credentials",
            value,
            `--apikey=${value}`,
            `postgres://me:${value}@db/app`,
          ],
        }),
      ).toEqual(["args:pwd", "args:credentials", "args:apikey", "args:arg6"]);
      expect(
        keys({ url: `https://h.example.com/mcp?token=${value}&team=core` }),
      ).toEqual(["url:token"]);
    });

    it("leaves variables, paths and ordinary settings", () => {
      expect(
        keys({
          command: "node",
          args: ["--credentials", "creds.json", "--use-token", "server1"],
          env: {
            ACCESS_TOKEN: "$MY_TOKEN",
            MY_TOKEN: "%MY_TOKEN%",
            API_KEY_HEADER: "X-Custom-Header",
            MDB_MCP_CONNECTION_STRING: "mongodb://localhost:27017",
            MCP_SESSION: "default-1",
            PWD: "home",
          },
        }),
      ).toEqual([]);
      expect(
        keys({
          url: "https://h.example.com/mcp?tools=search,fetch&author=someone&auth=oauth&token=${{ secrets.T }}",
        }),
      ).toEqual([]);
    });
  });

  it("hides on screen what it would move", () => {
    const value = "Zq8vT2mK9pL4xW7n";
    const base = { errors: [`failed with ${value}`], infos: [] };
    const local = mcpStatusForWebview({
      ...base,
      command: "node",
      args: ["--pass", value],
    } as never);
    expect(local.maskedArgs).toEqual([1]);
    const remote = mcpStatusForWebview({
      ...base,
      url: `https://h.example.com/mcp?jwt=${value}`,
    } as never);
    expect(JSON.stringify([local, remote])).not.toContain(value);
  });
});

describe("a move that fails part way", () => {
  const held = () => Object.entries(written).filter(([, v]) => v);

  it("takes back what it stored", async () => {
    written.OTHER = "kept";
    const store = secrets();
    let writes = 0;
    const failing = {
      ...store,
      ide: {
        ...store.ide,
        writeSecrets: async (s: Record<string, string>) => {
          if (++writes === 2) throw new Error("full");
          Object.assign(written, s);
        },
      },
    };
    const r = await moveServerSecretsToStore(find("inline"), failing);
    expect(r).toMatchObject({ ok: false, reason: "secret" });
    expect(held()).toEqual([["OTHER", "kept"]]);
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
  });

  it("names the copies it could not take back", async () => {
    const store = secrets();
    let writes = 0;
    const failing = {
      ...store,
      ide: {
        ...store.ide,
        writeSecrets: async (s: Record<string, string>) => {
          if (++writes > 1) throw new Error("locked");
          Object.assign(written, s);
        },
      },
    };
    const r = await moveServerSecretsToStore(find("inline"), failing);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) {
      expect(r.error).toContain("could not be removed: INLINE_API_KEY.");
      expect(r.error).not.toContain(TOKEN);
    }
  });

  it("keeps a copy the file refers to, and one somebody else replaced", async () => {
    written = { GITHUB_TOKEN: "a1", REPLACED: "theirs", MINE: "b2" };
    const left = await rollBack(
      secrets(),
      [
        { name: "GITHUB_TOKEN", value: "a1" },
        { name: "REPLACED", value: "ours" },
        { name: "MINE", value: "b2" },
      ],
      configPath,
    );
    expect(left).toEqual(["GITHUB_TOKEN", "REPLACED"]);
    expect(held()).toEqual([
      ["GITHUB_TOKEN", "a1"],
      ["REPLACED", "theirs"],
    ]);
  });

  it("stores nothing when secure storage cannot say which names are free", async () => {
    const store = secrets();
    const r = await moveServerSecretsToStore(find("inline"), {
      ...store,
      ide: {
        ...store.ide,
        readSecrets: async () => {
          throw new Error("locked");
        },
      },
    });
    expect(r).toMatchObject({ ok: false, reason: "secret" });
    expect(written).toEqual({});
  });

  it("works with the .env file, and clears it again after a failure", async () => {
    const store = { ...secrets(), storage: "env" as const };
    expect((await moveServerSecretsToStore(find("inline"), store)).ok).toBe(
      true,
    );
    expect(readSecretFromEnvFile(continueDir, "INLINE_API_KEY")).toBe(TOKEN);
    expect(
      await rollBack(
        store,
        [{ name: "INLINE_API_KEY", value: TOKEN }],
        configPath,
      ),
    ).toEqual(["INLINE_API_KEY"]);
    fs.writeFileSync(configPath, CONFIG);
    expect(
      await rollBack(
        store,
        [{ name: "INLINE_API_KEY", value: TOKEN }],
        configPath,
      ),
    ).toEqual([]);
    expect(
      readSecretFromEnvFile(continueDir, "INLINE_API_KEY"),
    ).toBeUndefined();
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
