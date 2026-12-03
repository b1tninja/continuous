import type { LintFinding } from "./commandLint";

/**
 * ShellCheck-class rules that need no binary (plans/command-lint.md, R5). They
 * read one statement at a time and only flag the forms that can do damage when
 * the variable or the directory is not what the author thought:
 *
 * - CL050 (SC2164): `cd dir` on its own, with more commands after it. If the
 *   `cd` fails the rest runs in the wrong directory.
 * - CL051 (SC2115): `rm -r "$DIR/..."`. If DIR is empty the path becomes `/...`.
 *
 * SC2086 and SC2035 wait for the measurement of R1 (row R27).
 */

/** Statements of one line, split on `;` outside quotes, with the text before each. */
function statements(
  line: string,
  insideQuotes: (text: string, index: number) => boolean,
): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ";" && !insideQuotes(line, i)) {
      out.push(line.slice(start, i));
      start = i + 1;
    }
  }
  out.push(line.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/** `rm -r` (or -R, -rf) with an argument that starts with a variable and a slash. */
function unguardedRmTarget(statement: string): string | undefined {
  const m = /^(?:sudo\s+)?rm\s+((?:-\S+\s+)+)(.+)$/.exec(statement);
  if (!m || !/^-[a-zA-Z]*[rR]|--recursive/.test(m[1].trim())) return undefined;
  for (const arg of m[2].split(/\s+/)) {
    // A `:?` makes the shell stop when the variable is empty
    if (/:\?/.test(arg)) continue;
    if (/^"?\$\{?\w+\}?"?\//.test(arg)) return arg;
  }
  return undefined;
}

export function lintShellcheckClass(
  command: string,
  skipLines: Set<number>,
  findings: LintFinding[],
  insideQuotes: (text: string, index: number) => boolean,
): void {
  if (/^\s*set\s+-[a-z]*e/m.test(command)) return;
  const lines = command.split(/\r?\n/);
  const all: { text: string; line: number }[] = [];
  lines.forEach((text, i) => {
    if (skipLines.has(i)) return;
    for (const s of statements(text, insideQuotes)) {
      all.push({ text: s, line: i + 1 });
    }
  });
  all.forEach((st, index) => {
    const cd = /^cd\s+(\S+)$/.exec(st.text);
    if (cd && index < all.length - 1) {
      findings.push({
        code: "CL050",
        severity: "warn",
        line: st.line,
        message: `cd ${cd[1]} is followed by more commands, and if it fails they run in the wrong directory (SC2164).`,
        advice: `Write cd ${cd[1]} && ... so the rest runs only after it worked, or cd ${cd[1]} || exit.`,
      });
    }
    const target = unguardedRmTarget(st.text);
    if (target) {
      findings.push({
        code: "CL051",
        severity: "warn",
        line: st.line,
        message: `rm -r ${target}: if the variable is empty the path starts at / (SC2115).`,
        advice:
          'Use "${VAR:?}/..." so the shell stops when it is empty, or write the path out.',
      });
    }
  });
}
