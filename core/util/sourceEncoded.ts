/** The platform of this process; the chat webview, which has no `process`, is not Windows. */
function hostPlatform(): NodeJS.Platform {
  return typeof process !== "undefined" ? process.platform : "linux";
}

/**
 * `bash -lc 'source <(echo <base64> | base64 -d)'`: bash runs `command`
 * exactly as written, whatever passes the command line between (wsl.exe,
 * `docker run`). The base64 alphabet has nothing for a command line parser to
 * mangle (`wsl.exe` was seen to drop the quotes from `<<'EOF'`), and sourcing
 * keeps the command in the login shell itself, so `exit N`, `cd` and standard
 * input behave as they do for `bash -c`. Shared by the WSL and container
 * executors. A Windows command line holds about 32,000 characters, so a very
 * long command (over about 24,000 before encoding) fails to start there.
 */
export function sourceEncodedArgs(
  command: string,
  platform: NodeJS.Platform = hostPlatform(),
): string[] {
  const refusal = commandTooLongMessage(command, platform);
  if (refusal) {
    throw new Error(refusal);
  }
  const encoded = Buffer.from(command, "utf8").toString("base64");
  return ["bash", "-lc", `source <(echo ${encoded} | base64 -d)`];
}

/**
 * The most bytes of a command that fit on a Windows command line once it is
 * base64 encoded (about 32,000 characters of line, three bytes in four).
 */
export const MAX_ENCODED_COMMAND_BYTES = 24_000;

/**
 * Why a command is refused before it is started, or undefined. Only Windows
 * has the short command line; the message tells the agent what to do instead.
 */
export function commandTooLongMessage(
  command: string,
  platform: NodeJS.Platform = hostPlatform(),
): string | undefined {
  if (platform !== "win32") {
    return undefined;
  }
  // TextEncoder, not Buffer: the chat webview bundles this file and has no Buffer
  const bytes = new TextEncoder().encode(command).length;
  if (bytes <= MAX_ENCODED_COMMAND_BYTES) {
    return undefined;
  }
  return `The command is ${bytes} bytes long and the limit for a command run in WSL or a container on Windows is ${MAX_ENCODED_COMMAND_BYTES}. Write the script to a file in the workspace and run the file.`;
}
