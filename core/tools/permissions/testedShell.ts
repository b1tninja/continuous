import { executionShell, type ShellKind } from "../../util/shell";

/** The shell a rule test read a command with, in words and with how that is known. */
export interface TestedShell {
  kind: ShellKind;
  /**
   * "chosen": the test was told which shell to use.
   * "spawned": the shell this process starts for the terminal tool.
   * "terminal": a terminal whose shell this process cannot see.
   */
  source: "chosen" | "spawned" | "terminal";
  /** "Windows PowerShell 5.1", "bash in WSL", "bash (chosen for this test)" */
  label: string;
}

/**
 * Which shell a test used. A shell given to the test is named as given; with
 * none given it is the one the terminal tool would use here, labelled the way
 * the approval card words it.
 */
export function testedShell(chosen: ShellKind | undefined): TestedShell {
  if (chosen) {
    return {
      kind: chosen,
      source: "chosen",
      label:
        chosen === "unknown"
          ? "not known (chosen for this test)"
          : `${chosen} (chosen for this test)`,
    };
  }
  const shell = executionShell();
  return { kind: shell.kind, source: shell.source, label: shell.label };
}
