import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import FileSystemIde from "../../util/filesystem";
import { loadMarkdownSkills } from "./loadMarkdownSkills";

describe("loadMarkdownSkills folders", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-agents-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeSkill = (
    root: string,
    folder: string,
    name: string,
    d: string,
  ) => {
    const skillDir = path.join(dir, root, "skills", folder);
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${d}\n---\n\nbody\n`,
    );
  };
  const ide = () => new FileSystemIde(pathToFileURL(dir).href);

  it("reads skills from .agents/skills", async () => {
    writeSkill(".agents", "a", "agent-skill", "from agents");
    const { skills } = await loadMarkdownSkills(ide());
    expect(skills.map((s) => s.name)).toContain("agent-skill");
  });

  it("orders .continuous before .agents before .claude", async () => {
    writeSkill(".claude", "x", "same", "claude");
    writeSkill(".agents", "x", "same", "agents");
    writeSkill(".continuous", "x", "same", "continuous");
    const { skills } = await loadMarkdownSkills(ide());
    expect(
      skills.filter((s) => s.name === "same").map((s) => s.description),
    ).toEqual(["continuous", "agents", "claude"]);
  });
});
