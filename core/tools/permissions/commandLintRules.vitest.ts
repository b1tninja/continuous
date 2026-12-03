import { beforeAll, describe, expect, it } from "vitest";
import { equivalentEditCall, findHeredocs, lintCommand } from "./commandLint";
import { initTreeSitterBash } from "./treeSitterBash";

beforeAll(async () => {
  await initTreeSitterBash();
});

const codes = (c: string) => lintCommand(c, "bash").map((f) => f.code);
const advice = (c: string, code: string) =>
  lintCommand(c, "bash").find((f) => f.code === code)?.advice ?? "";
const NL = "\n";

describe("equivalentEditCall (R6)", () => {
  it("fills in path and content from a quoted heredoc", () => {
    const text = advice(
      ["cat > src/a.ts <<'EOF'", 'const a = "$x";', "EOF"].join(NL),
      "CL010",
    );
    expect(text).toContain(
      "create_new_file " +
        JSON.stringify({ filepath: "src/a.ts", contents: 'const a = "$x";\n' }),
    );
  });

  it("marks an append", () => {
    const [h] = findHeredocs(["cat >> log.txt <<'EOF'", "x", "EOF"].join(NL));
    expect(equivalentEditCall(h)).toContain('"append":true');
    const [t] = findHeredocs(["tee -a log.txt <<'EOF'", "x", "EOF"].join(NL));
    expect(equivalentEditCall(t)).toContain('"append":true');
  });

  it("strips tabs of <<-", () => {
    const [h] = findHeredocs(["cat > a <<-EOF", "\tone", "\tEOF"].join(NL));
    expect(equivalentEditCall(h)).toBe(
      'create_new_file {"filepath":"a","contents":"one\\n"}',
    );
  });

  it("gives no call when the text would not arrive the same", () => {
    const expand = advice(
      ["cat > a.sh <<EOF", "echo $HOME", "EOF"].join(NL),
      "CL010",
    );
    expect(expand).not.toContain("create_new_file");
    const built = ["cat > $OUT <<'EOF'", "x", "EOF"].join(NL);
    expect(advice(built, "CL010")).not.toContain("create_new_file");
    expect(codes(built)).toContain("CL010");
  });

  it("names a long body instead of copying it", () => {
    const body = "x".repeat(3000);
    const text = advice(
      ["cat > big.txt <<'EOF'", body, "EOF"].join(NL),
      "CL010",
    );
    expect(text).toContain("written in parts");
    expect(text).not.toContain(body);
  });
});

describe("shellcheck-class rules (R5, R27)", () => {
  it("flags cd followed by more commands (SC2164)", () => {
    expect(codes("cd build; rm -rf ./out")).toContain("CL050");
    expect(codes("cd build" + NL + "make")).toContain("CL050");
  });

  it("leaves a guarded or final cd alone", () => {
    expect(codes("cd build && make")).not.toContain("CL050");
    expect(codes("cd build || exit 1" + NL + "make")).not.toContain("CL050");
    expect(codes("cd build")).not.toContain("CL050");
    expect(codes("set -e" + NL + "cd build" + NL + "make")).not.toContain(
      "CL050",
    );
  });

  it("flags rm -rf of a variable path (SC2115)", () => {
    expect(codes('rm -rf "$DIR/"')).toContain("CL051");
    expect(codes("rm -rf $DIR/build")).toContain("CL051");
    expect(codes('rm -rf "${DIR}"/*')).toContain("CL051");
  });

  it("leaves guarded and literal rm targets alone", () => {
    expect(codes('rm -rf "${DIR:?}/"')).not.toContain("CL051");
    expect(codes("rm -rf ./build")).not.toContain("CL051");
    expect(codes('rm -f "$FILE"')).not.toContain("CL051");
    expect(codes('rm -rf "$DIR"')).not.toContain("CL051");
  });

  it("does not read heredoc bodies or quoted text as statements", () => {
    expect(
      codes(["cat > a.sh <<'EOF'", "cd x", "make", "EOF"].join(NL)),
    ).not.toContain("CL050");
    expect(codes('echo "cd x; make"')).not.toContain("CL050");
  });
});
