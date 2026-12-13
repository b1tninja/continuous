/*
  "Edit the file" on an MCP server's card. The page holds two spellings of a
  file: a path (what the server list reads from disk, `C:\Users\me\x.yaml`) and
  a URI (what the loaded config records, `file:///c%3A/...`). The editors'
  `openFile` message takes a URI only; handed a Windows path it read `C:` as a
  scheme and opened nothing, without saying so.
*/

const HAS_SCHEME = /^[a-z][a-z0-9+.-]+:\/\//i;

const encode = (segments: string[]) =>
  segments.map((s) => encodeURIComponent(s)).join("/");

/** A path or a URI as a URI: spaces and non-ASCII characters are encoded. */
export function fileUriFromPath(pathOrUri: string): string {
  if (HAS_SCHEME.test(pathOrUri)) return pathOrUri;
  const slashed = pathOrUri.replace(/\\/g, "/");
  // \\host\share\file
  if (slashed.startsWith("//")) {
    const [host, ...rest] = slashed.slice(2).split("/");
    return `file://${host}/${encode(rest)}`;
  }
  const drive = /^([A-Za-z]:)(\/.*)?$/.exec(slashed);
  if (drive) {
    const rest = (drive[2] ?? "/").split("/").slice(1);
    return `file:///${drive[1]}/${encode(rest)}`;
  }
  return `file:///${encode(slashed.replace(/^\/+/, "").split("/"))}`;
}

export interface OpenTarget {
  /** What to ask the editor to open; absent when there is nothing to open */
  uri?: string;
  /** The file as the person knows it, for the messages */
  display?: string;
  /** Said when the file is not the server's own */
  note?: string;
}

/**
 * Which file "Edit the file" opens, and why. A server with no file of its
 * own (declared inline in the config) opens the selected config and says so.
 */
export function openTargetFor(
  file: string | undefined,
  profileUri: string | undefined,
): OpenTarget {
  if (file) return { uri: fileUriFromPath(file), display: file };
  if (profileUri) {
    return {
      uri: fileUriFromPath(profileUri),
      display: profileUri,
      note: "This server has no file of its own: it is declared in the selected config, so that file is opened.",
    };
  }
  return {};
}
