import { describe, expect, it } from "vitest";

import { checkPlacement } from "./environmentContract";
import { SNAP_4_2, SNAP_4_3 } from "./environmentFixtures";
import {
  renderEnvironment,
  type EnvironmentSnapshot,
} from "./environmentPrompt";
import {
  MAX_PROJECT_TOOLS,
  projectToolsLine,
  projectToolsOf,
} from "./projectTools";
import { secretCases } from "./secretScan/fixtures";

const CLI = { surface: "cli", detail: "standard" } as const;
const IDE = { surface: "ide-agent", detail: "standard" } as const;

function withFiles(
  snap: EnvironmentSnapshot,
  rootFileNames: string[],
): EnvironmentSnapshot {
  return { ...snap, workspace: { ...snap.workspace, rootFileNames } };
}

describe("projectToolsOf", () => {
  it("names the manager and runtime from lockfile names", () => {
    expect(projectToolsLine(["package.json", "pnpm-lock.yaml", "src"])).toBe(
      "Project tools (from files in the workspace root): pnpm (Node.js)",
    );
    expect(projectToolsLine(["uv.lock", "pyproject.toml"])).toBe(
      "Project tools (from files in the workspace root): uv (Python)",
    );
  });

  it("covers the listed file kinds", () => {
    const cases: Array<[string, string]> = [
      ["yarn.lock", "yarn"],
      ["bun.lock", "bun"],
      ["bun.lockb", "bun"],
      ["package-lock.json", "npm"],
      ["poetry.lock", "Poetry"],
      ["Cargo.lock", "Cargo"],
      ["go.mod", "Go modules"],
      ["App.csproj", "dotnet"],
      ["app.SLN", "dotnet"],
      ["pom.xml", "Maven"],
      ["build.gradle", "Gradle"],
      ["build.gradle.kts", "Gradle"],
    ];
    for (const [file, manager] of cases) {
      expect(projectToolsOf([file]).map((t) => t.manager)).toEqual([manager]);
    }
  });

  it("is case-sensitive for exact names and lists each tool once, in a fixed order", () => {
    expect(projectToolsOf(["cargo.lock", "YARN.LOCK"])).toEqual([]);
    const a = projectToolsOf(["uv.lock", "yarn.lock", "yarn.lock"]);
    const b = projectToolsOf(["yarn.lock", "uv.lock"]);
    expect(a).toEqual(b);
    expect(a.map((t) => t.manager)).toEqual(["yarn", "uv"]);
  });

  it("returns nothing for no match and caps a polyglot root", () => {
    expect(projectToolsLine([])).toBeUndefined();
    expect(projectToolsLine(["README.md", "src"])).toBeUndefined();
    const all = [
      "pnpm-lock.yaml",
      "uv.lock",
      "Cargo.lock",
      "go.mod",
      "pom.xml",
      "composer.lock",
    ];
    expect(projectToolsOf(all)).toHaveLength(MAX_PROJECT_TOOLS);
  });

  it("never repeats a file name: a planted secret in a name is not rendered", () => {
    const pat = secretCases().find((c) => c.ruleId === "github-pat")!.value;
    const names = [`${pat}.csproj`, `${pat}-lock.json`, "pnpm-lock.yaml"];
    const line = projectToolsLine(names)!;
    expect(line).not.toContain(pat);
    const d = renderEnvironment(withFiles(SNAP_4_2, names), CLI);
    expect(d.firstMessageBlock).not.toContain(pat);
    expect(d.systemLine).not.toContain(pat);
    expect(d.toolSentence).not.toContain(pat);
  });
});

describe("the project tools line in the first-user block", () => {
  it("appears in the first-user block only, never in the shared prefix", () => {
    const snap = withFiles(SNAP_4_2, ["pnpm-lock.yaml"]);
    const d = renderEnvironment(snap, CLI);
    const line =
      "Project tools (from files in the workspace root): pnpm (Node.js)";
    expect(d.firstMessageBlock).toContain(line);
    expect(d.systemLine).not.toContain("pnpm");
    expect(d.toolSentence).not.toContain("pnpm");
    expect(d.placements).toContainEqual({
      id: "projectTools",
      region: "firstUser",
    });
    // the shared prefix hash is unchanged by it
    expect(d.hash).toBe(renderEnvironment(SNAP_4_2, CLI).hash);
  });

  it("is left out at minimal, and when no file matches", () => {
    const snap = withFiles(SNAP_4_2, ["pnpm-lock.yaml"]);
    const min = renderEnvironment(snap, { surface: "cli", detail: "minimal" });
    expect(min.firstMessageBlock).not.toContain("Project tools");
    const none = renderEnvironment(withFiles(SNAP_4_2, ["a.txt"]), CLI);
    expect(none.firstMessageBlock).not.toContain("Project tools");
    expect(none.fieldReport.find((r) => r.id === "projectTools")?.region).toBe(
      "-",
    );
  });

  it("is byte-identical to the old output when the snapshot has no file names", () => {
    const plain = renderEnvironment(SNAP_4_3, IDE);
    const empty = renderEnvironment(withFiles(SNAP_4_3, []), IDE);
    expect(empty.firstMessageBlock).toBe(plain.firstMessageBlock);
    expect(empty.sessionHash).toBe(plain.sessionHash);
  });

  it("the contract still has no placement problems", () => {
    expect(checkPlacement()).toEqual([]);
  });
});
