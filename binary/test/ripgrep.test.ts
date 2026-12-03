import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";

// ripgrep.js is CommonJS and has no type declarations.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { extractArchive } = require("../utils/ripgrep.js");

describe("ripgrep extractArchive (tar)", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rg-extract-"));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("extracts rg from a .tar.gz and strips the top-level directory", async () => {
    // Mirror the layout of the upstream release: <name>/rg and <name>/README.
    const src = path.join(tmp, "src");
    fs.mkdirSync(path.join(src, "x"), { recursive: true });
    fs.writeFileSync(path.join(src, "x", "rg"), "#!/bin/sh\necho rg\n");
    fs.writeFileSync(path.join(src, "x", "README"), "not extracted");

    const archive = path.join(tmp, "rg.tar.gz");
    await tar.create({ gzip: true, file: archive, cwd: src }, ["x"]);

    const out = path.join(tmp, "out");
    fs.mkdirSync(out);
    await extractArchive(archive, out, "linux");

    expect(fs.readFileSync(path.join(out, "rg"), "utf8")).toBe(
      "#!/bin/sh\necho rg\n",
    );
    expect(fs.readdirSync(out)).toEqual(["rg"]);
  });
});
