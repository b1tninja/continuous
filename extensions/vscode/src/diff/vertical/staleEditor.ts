/**
 * VS Code refuses a call on a TextEditor that is no longer live (the tab was
 * closed, moved to another group or replaced) with
 * "Illegal argument: TextEditor(vs.editor.ICodeEditor:1,$model35)". An apply
 * holds one editor for its whole run, so it met this when the person or the
 * editor moved the tab meanwhile, and the edit failed with no way to know the
 * file was fine. The same call on the live editor works.
 */
export function isStaleEditorError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /illegal argument:\s*TextEditor\(/i.test(message);
}
