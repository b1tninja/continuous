import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  SecretType,
  unrollAssistantFromContent,
} from "@continuedev/config-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getContinueGlobalPath } from "../../util/paths";
import {
  inspectProjectConfig,
  revokeProjectConfig,
  trustProjectScopes,
} from "../projectTrust";

import { findPlaintextSecrets } from "./editMcpServers";
import { projectMcpServerDir } from "./manageMcpServers";
import {
  type McpWizardHost,
  registerMcpWizardHandlers,
} from "./protocolHandlers";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue(undefined),
}));

const TOKEN = "ghp_" + "S4v3dS3rv3r".repeat(3) + "abc";
const OTHER = "ghp_" + "0th3rV4lu3x".repeat(3) + "xyz";

const config = (body: string) =>
  `name: test\nversion: 1.0.0\nschema: v1\nmcpServers:\n${body}`;

const CONFIG = config(`  # keep me
  - name: inline
    command: node
    args: [server.js]
    env:
      API_KEY: ${TOKEN}
      LOG_LEVEL: debug
  - name: clean
    url: https://docs.example.com/mcp
    requestOptions:
      headers:
        Authorization: Bearer \${{ secrets.CLEAN_KEY }}
`);
const APPROVED = [{ where: "env", key: "API_KEY" }];
const INLINE = { name: "inline", scope: "user" };

type Handler = (msg: { data: unknown }) => Promise<unknown>;
let dir: string;
let configPath: string;
let continueDir: string;
let projectDir: string;
let handlers: Map<string, Handler>;
let stored: Record<string, string>;
let reloads: string[];
let sent: string[];
let onWrite: (() => void) | undefined;

function register(extra: Partial<McpWizardHost> = {}) {
  handlers = new Map();
  registerMcpWizardHandlers(
    ((name: string, h: Handler) => handlers.set(name, h)) as never,
    {
      configPath: () => configPath,
      continueDir: () => continueDir,
      projectDir: async () => projectDir,
      ide: {
        readSecrets: async (names: string[]) =>
          Object.fromEntries(
            names.filter((n) => n in stored).map((n) => [n, stored[n]]),
          ),
        writeSecrets: async (s: Record<string, string>) => {
          onWrite?.();
          Object.assign(stored, s);
        },
      },
      secretStorage: async () => "secure",
      reload: async (reason) => {
        reloads.push(reason);
      },
      ...extra,
    },
  );
}

async function call(name: string, data?: unknown): Promise<any> {
  const wire =
    data === undefined ? undefined : JSON.parse(JSON.stringify(data));
  const text = JSON.stringify(await handlers.get(name)!({ data: wire }));
  sent.push(text);
  return JSON.parse(text);
}

const listed = async (name: string) =>
  (await call("mcp/list")).servers.find((s: any) => s.name === name);

const moveInline = (extra: Record<string, unknown> = {}) =>
  call("mcp/moveToSecrets", {
    target: INLINE,
    consent: true,
    approved: APPROVED,
    ...extra,
  });

function projectServer(): string {
  const mcpDir = projectMcpServerDir(projectDir);
  fs.mkdirSync(mcpDir, { recursive: true });
  const file = path.join(mcpDir, "shared.yaml");
  fs.writeFileSync(
    file,
    config(
      `  - name: shared\n    command: node\n    env:\n      API_KEY: ${OTHER}\n`,
    ),
  );
  return file;
}

function trustProject() {
  const mcp = inspectProjectConfig(projectDir).find((s) => s.scope === "mcp")!;
  trustProjectScopes(projectDir, { mcp: mcp.fingerprint });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-saved-"));
  continueDir = path.join(dir, "global");
  projectDir = path.join(dir, "project");
  fs.mkdirSync(continueDir);
  fs.mkdirSync(projectDir);
  configPath = path.join(continueDir, "config.yaml");
  fs.writeFileSync(configPath, CONFIG);
  stored = { CLEAN_KEY: OTHER };
  reloads = [];
  sent = [];
  onWrite = undefined;
  register();
});

afterEach(() => {
  revokeProjectConfig(projectDir);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const text of sent) {
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(OTHER);
  }
});

describe("mcp/exportJson", () => {
  it("answers with the entry from its file, credentials as references", async () => {
    const r = await call("mcp/exportJson", INLINE);
    expect(r).toMatchObject({
      ok: true,
      replaced: ["INLINE_API_KEY"],
      omitted: [],
    });
    expect(JSON.parse(r.json).mcpServers.inline.env).toEqual({
      API_KEY: "${INLINE_API_KEY}",
      LOG_LEVEL: "debug",
    });
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
    expect(reloads).toEqual([]);
  });

  it("never reads the secret store", async () => {
    const readSecrets = vi.fn(async () => stored);
    register({ ide: { readSecrets, writeSecrets: async () => {} } });
    const r = await call("mcp/exportJson", { name: "clean", scope: "user" });
    expect(r.json).toContain("Bearer ${CLEAN_KEY}");
    expect(r.variables).toEqual(["CLEAN_KEY"]);
    expect(readSecrets).not.toHaveBeenCalled();
  });

  it("pastes back with each credential to fill in and its surroundings kept", async () => {
    const remote = await call("mcp/parsePaste", {
      text: (await call("mcp/exportJson", { name: "clean", scope: "user" }))
        .json,
    });
    expect(remote.candidates[0].draft.headers).toEqual([
      {
        name: "Authorization",
        value: "",
        secret: true,
        around: { before: "Bearer ", after: "", variable: "CLEAN_KEY" },
      },
    ]);

    const paste = async (entry: Record<string, unknown>) =>
      (
        await call("mcp/parsePaste", {
          text: JSON.stringify({ mcpServers: { s: entry } }),
        })
      ).candidates[0];
    const local = await paste({
      command: "node",
      args: ["--token", "${S_ARG_2}", "--api-key=${S_ARG_3}", "${HOME}/x"],
    });
    expect(local.draft.args).toEqual(["--token", "", "", "${HOME}/x"]);
    expect(local.draft.secretArgs).toEqual([1, 2]);
    expect(local.draft.argsAround[1]).toEqual({
      index: 2,
      before: "--api-key=",
      after: "",
      variable: "S_ARG_3",
    });
    expect(local.warnings).toEqual([
      "Credentials to fill in (the paste names variables in their place): S_ARG_2, S_ARG_3.",
      "Contains variables that Continuous does not fill in: ${HOME}. Replace them with real values.",
    ]);

    const query = await paste({
      type: "http",
      url: "https://h.example.com/mcp?token=${S_TOKEN}&team=core",
      headers: { Authorization: "Bearer ${{ secrets.MINE }}" },
    });
    expect(query.draft.url).toBe("https://h.example.com/mcp?token=&team=core");
    expect(query.draft.headers[0].value).toBe("Bearer ${{ secrets.MINE }}");
  });

  it("refuses an unknown server and a request without a scope", async () => {
    expect(
      await call("mcp/exportJson", { name: "nope", scope: "user" }),
    ).toMatchObject({ ok: false });
    expect(await call("mcp/exportJson", { name: "inline" })).toMatchObject({
      ok: false,
    });
    expect(await call("mcp/exportJson")).toMatchObject({ ok: false });
  });
});

describe("mcp/moveToSecrets", () => {
  it("lists the keys to move, and nothing for a server without any", async () => {
    expect((await listed("inline")).plaintextSecrets).toEqual(APPROVED);
    expect(await listed("clean")).not.toHaveProperty("plaintextSecrets");
  });

  it("stores the credential, rewrites the file and reloads", async () => {
    expect(await moveInline()).toEqual({
      ok: true,
      name: "inline",
      file: configPath,
      secretsStored: ["INLINE_API_KEY"],
      storage: "secure",
      warnings: [],
    });
    expect(stored.INLINE_API_KEY).toBe(TOKEN);
    const text = fs.readFileSync(configPath, "utf8");
    expect(text).not.toContain(TOKEN);
    expect(text).toContain("API_KEY: ${{ secrets.INLINE_API_KEY }}");
    expect(text).toContain("# keep me");
    expect(reloads).toHaveLength(1);
    expect(await listed("inline")).not.toHaveProperty("plaintextSecrets");
    expect(await moveInline()).toMatchObject({ ok: false, reason: "nothing" });
  });

  it("moves nothing without an explicit yes", async () => {
    for (const consent of [undefined, false, "true", 1]) {
      expect(await moveInline({ consent })).toMatchObject({
        ok: false,
        reason: "no-consent",
      });
    }
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
    expect(Object.keys(stored)).toEqual(["CLEAN_KEY"]);
  });

  it("moves nothing the person was not shown", async () => {
    fs.writeFileSync(
      configPath,
      CONFIG.replace("LOG_LEVEL: debug", `OTHER_TOKEN: ${OTHER}`),
    );
    const before = fs.readFileSync(configPath, "utf8");
    expect(await moveInline()).toMatchObject({ ok: false, reason: "changed" });
    expect(await moveInline({ approved: undefined })).toMatchObject({
      ok: false,
      reason: "changed",
    });
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(reloads).toEqual([]);
  });

  it("does not undo an edit made while the secret was stored", async () => {
    const edited = CONFIG.replace("debug", "info");
    onWrite = () => fs.writeFileSync(configPath, edited);
    expect(await moveInline()).toMatchObject({ ok: false, reason: "changed" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(edited);
    expect(stored.INLINE_API_KEY).toBeFalsy();
    expect(stored.CLEAN_KEY).toBe(OTHER);
  });

  it("overwrites no stored secret, also under a numbered name", async () => {
    stored.INLINE_API_KEY = "first";
    stored.INLINE_API_KEY_2 = "second";
    expect((await moveInline()).secretsStored).toEqual(["INLINE_API_KEY_3"]);
    expect(stored.INLINE_API_KEY_2).toBe("second");
  });

  it("takes no name another entry refers to", async () => {
    fs.writeFileSync(configPath, CONFIG.replace("CLEAN_KEY", "INLINE_API_KEY"));
    expect((await moveInline()).secretsStored).toEqual(["INLINE_API_KEY_2"]);
  });

  it("runs two requests one after the other", async () => {
    const [a, b] = await Promise.all([moveInline(), moveInline()]);
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, reason: "nothing" });
  });

  it("refuses a value that would not load back unchanged", async () => {
    const text = config(
      // The quotes stay around the reference, where a backslash is an escape
      `  - name: inline\n    url: https://h.example.com/mcp\n    apiKey: "abc123\\\\ndef456"\n`,
    );
    fs.writeFileSync(configPath, text);
    const r = await moveInline({
      approved: [{ where: "apiKey", key: "API_KEY" }],
    });
    expect(r).toMatchObject({ ok: false, reason: "secret" });
    expect(r.error).not.toContain("abc123");
    expect(fs.readFileSync(configPath, "utf8")).toBe(text);
    expect(Object.keys(stored)).toEqual(["CLEAN_KEY"]);
  });

  it("loads back through the config loader with the same values", async () => {
    const load = async () => {
      const r = await unrollAssistantFromContent(
        { uriType: "file", fileUri: "file:///config.yaml" },
        fs.readFileSync(configPath, "utf8"),
        { getContent: async () => undefined } as never,
        {
          currentUserSlug: "",
          renderSecrets: true,
          platformClient: {
            resolveFQSNs: async (fqsns) =>
              fqsns.map((fqsn) => ({
                found: true,
                fqsn,
                value: stored[fqsn.secretName],
                secretLocation: {
                  secretName: fqsn.secretName,
                  secretType: SecretType.LocalEnv,
                },
              })),
          },
        },
      );
      return r.config?.mcpServers;
    };
    fs.writeFileSync(
      configPath,
      config(
        `  - name: inline\n    command: node\n    args: [--token, ${TOKEN}, "--api-key=${TOKEN}"]\n    env: { API_KEY: ${TOKEN} }\n` +
          `  - name: remote\n    url: https://h.example.com/mcp\n    apiKey: ${TOKEN}\n    oauth: { clientId: abc, clientSecret: ${TOKEN} }\n    requestOptions:\n      headers:\n        X-Api-Key: ${TOKEN}\n        Authorization: Bearer ${TOKEN}\n` +
          `  - name: parts\n    command: node\n    args: ["postgres://me:Xk29fjQpw@db/app", "--header", "Authorization: Bearer Zq8vT2mK9pL4"]\n    env:\n      OPENAPI_MCP_HEADERS: '{"Authorization": "Bearer Zq8vT2mK9pL4", "Notion-Version": "2025-09-03"}'\n      DSN: host=db user=me password=Xk29fjQpw\n` +
          `  - name: query\n    url: https://h.example.com/mcp?tavilyApiKey=a%2Bb9c8d7e6&team=core\n`,
      ),
    );
    const before = await load();
    expect(before).toHaveLength(4);
    const counts = { inline: 3, remote: 4, parts: 4, query: 1 };
    for (const [name, count] of Object.entries(counts)) {
      const approved = (await listed(name)).plaintextSecrets;
      const r = await moveInline({ target: { name, scope: "user" }, approved });
      expect(r.secretsStored).toHaveLength(count);
    }
    const text = fs.readFileSync(configPath, "utf8");
    for (const v of [TOKEN, "Xk29fjQpw", "Zq8vT2mK9pL4", "a%2Bb9c8d7e6"]) {
      expect(text).not.toContain(v);
    }
    expect(stored.QUERY_TAVILYAPIKEY).toBe("a%2Bb9c8d7e6");
    expect(await load()).toEqual(before);
  });

  it("fills a moved key in the address for a test, and keeps it out of the answer", async () => {
    fs.writeFileSync(
      configPath,
      config(
        `  - name: inline\n    url: https://h.example.com/mcp?token=${TOKEN}\n`,
      ),
    );
    const urls: string[] = [];
    register({
      probe: async (d) => {
        urls.push(d.url ?? "");
        return {
          ok: false,
          tools: [],
          errors: [`no answer from ${d.url}`],
        } as never;
      },
    });
    const approved = [{ where: "url", key: "token" }];
    expect((await listed("inline")).plaintextSecrets).toEqual(approved);
    expect((await moveInline({ approved })).ok).toBe(true);
    const { draft } = await call("mcp/getDraft", INLINE);
    expect(draft.url).toContain("${{ secrets.INLINE_TOKEN }}");
    const r = await call("mcp/probe", { draft, consent: true });
    expect(r.ran).toBe(true);
    expect(urls).toEqual([`https://h.example.com/mcp?token=${TOKEN}`]);

    delete stored.INLINE_TOKEN;
    expect(await call("mcp/probe", { draft, consent: true })).toMatchObject({
      ran: false,
      reason: "missing-values",
    });
  });

  it("says when the file still holds a moved credential elsewhere", async () => {
    fs.writeFileSync(configPath, `${CONFIG}# old key ${TOKEN}\n`);
    const r = await moveInline();
    expect(r.ok).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("still holds a moved credential");
  });

  it("keeps the value out of a failure to store", async () => {
    onWrite = () => {
      throw new Error(`could not keep ${TOKEN}`);
    };
    expect(await moveInline()).toMatchObject({ ok: false, reason: "secret" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
  });

  it("never names an argument after a value written before it", () => {
    const sites = findPlaintextSecrets({
      name: "x",
      command: "node",
      args: [`--token=${TOKEN}`, OTHER],
    });
    expect(sites).toHaveLength(2);
    expect(JSON.stringify(sites)).not.toContain(TOKEN);
  });
});

describe("mcp/moveToSecrets: trust and read-only files", () => {
  const shared = () => ({
    name: "shared",
    scope: "project",
    folder: projectDir,
  });

  it("offers and does nothing in a folder that is not trusted", async () => {
    const file = projectServer();
    const before = fs.readFileSync(file, "utf8");
    expect(await listed("shared")).not.toHaveProperty("plaintextSecrets");
    expect(await moveInline({ target: shared() })).toMatchObject({
      ok: false,
      reason: "untrusted",
    });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(Object.keys(stored)).toEqual(["CLEAN_KEY"]);
  });

  it("moves in a trusted folder and leaves trusting it again to the person", async () => {
    const file = projectServer();
    trustProject();
    expect((await listed("shared")).plaintextSecrets).toEqual(APPROVED);
    expect(await moveInline({ target: shared() })).toMatchObject({
      ok: true,
      secretsStored: ["SHARED_API_KEY"],
      trustAgain: true,
    });
    expect(fs.readFileSync(file, "utf8")).not.toContain(OTHER);
    expect(inspectProjectConfig(projectDir)[0].trusted).toBe(false);
  });

  it("refuses a folder file reached through a link", async () => {
    const outside = path.join(dir, "outside");
    fs.mkdirSync(path.join(outside, "mcpServers"), { recursive: true });
    const file = path.join(outside, "mcpServers", "shared.yaml");
    fs.writeFileSync(
      file,
      config(
        `  - name: shared\n    command: node\n    env:\n      API_KEY: ${OTHER}\n`,
      ),
    );
    fs.symlinkSync(outside, path.join(projectDir, ".continuous"), "junction");
    register({ folderTrust: () => "trusted" });
    expect(await moveInline({ target: shared() })).toMatchObject({
      ok: false,
      reason: "read-only",
    });
    expect(fs.readFileSync(file, "utf8")).toContain(OTHER);
  });

  it("refuses when the selected config cannot be edited", async () => {
    register({ configEditable: () => false });
    expect(await listed("inline")).not.toHaveProperty("plaintextSecrets");
    expect(await moveInline()).toMatchObject({
      ok: false,
      reason: "read-only",
    });
    expect(fs.readFileSync(configPath, "utf8")).toBe(CONFIG);
  });

  it("refuses a config in a legacy .continue folder of the workspace", async () => {
    const legacy = path.join(projectDir, ".continue", "agents");
    fs.mkdirSync(legacy, { recursive: true });
    configPath = path.join(legacy, "old.yaml");
    fs.writeFileSync(configPath, CONFIG);
    expect(await moveInline()).toMatchObject({
      ok: false,
      reason: "read-only",
    });
  });

  // Root may write a file whatever its mode says
  it.skipIf(process.getuid?.() === 0)(
    "refuses a file that is read-only on disk",
    async () => {
      fs.chmodSync(configPath, 0o444);
      try {
        expect(await listed("inline")).not.toHaveProperty("plaintextSecrets");
        expect(await moveInline()).toMatchObject({
          ok: false,
          reason: "read-only",
        });
        expect(Object.keys(stored)).toEqual(["CLEAN_KEY"]);
      } finally {
        fs.chmodSync(configPath, 0o644);
      }
    },
  );
});

describe("mcp/moveToSecrets and the backup of config.yaml", () => {
  let globalDir: string;
  beforeEach(() => {
    globalDir = fs.mkdtempSync(path.join(getContinueGlobalPath(), "bak-"));
    configPath = path.join(globalDir, "config.yaml");
    fs.writeFileSync(configPath, CONFIG);
  });
  afterEach(() => fs.rmSync(globalDir, { recursive: true, force: true }));

  it("leaves no new backup holding the credential", async () => {
    expect((await moveInline()).warnings).toEqual([]);
    expect(fs.existsSync(`${configPath}.bak`)).toBe(false);
  });

  it("keeps an older backup and says it holds the credential", async () => {
    fs.writeFileSync(`${configPath}.bak`, CONFIG);
    const r = await moveInline();
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain(`${configPath}.bak`);
    expect(fs.readFileSync(`${configPath}.bak`, "utf8")).toBe(CONFIG);
  });
});
