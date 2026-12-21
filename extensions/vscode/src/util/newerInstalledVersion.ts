/**
 * Which extension folder name is a version of this extension, and the newest
 * one that is newer than the one running.
 *
 * VS Code unpacks each version of an extension into its own folder, named
 * `<publisher>.<name>-<version>` with `-<platform>` after it for a build made
 * for one platform (`b1tninja.continuous-2.74.0-win32-x64`). When an update is
 * installed while a window is open, that window keeps running the old code
 * until it is reloaded. The old code then fails in ways the new one does not,
 * and the person reads that as the fix not working.
 */

/** `1.2.3` as numbers, or undefined when it is not three of them. */
export function parseVersion(
  text: string,
): [number, number, number] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

/** Negative when `a` is older than `b`, positive when newer, 0 when equal. */
export function compareVersions(
  a: [number, number, number],
  b: [number, number, number],
): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * The newest installed version above `running`, or undefined when there is
 * none. `folderNames` are the names in the extensions folder; `extensionId` is
 * `publisher.name`, compared without regard to case. Folders of other
 * extensions, and names that carry no version, are ignored.
 */
export function newerInstalledVersion(
  running: string,
  folderNames: readonly string[],
  extensionId: string,
): string | undefined {
  const current = parseVersion(running);
  if (!current) return undefined;
  const prefix = `${extensionId.toLowerCase()}-`;
  let best: { text: string; parts: [number, number, number] } | undefined;
  for (const name of folderNames) {
    const lower = name.toLowerCase();
    if (!lower.startsWith(prefix)) continue;
    const text = /^(\d+\.\d+\.\d+)/.exec(lower.slice(prefix.length))?.[1];
    const parts = text ? parseVersion(text) : undefined;
    if (!text || !parts) continue;
    if (compareVersions(parts, current) <= 0) continue;
    if (!best || compareVersions(parts, best.parts) > 0) best = { text, parts };
  }
  return best?.text;
}
