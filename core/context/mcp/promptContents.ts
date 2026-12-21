/**
 * How long a config load waits for one MCP server to send a prompt's text.
 * The text only fills a slash command's preview, and the command fetches its
 * prompt again when it is used, so a slow server must not hold the load: it
 * was awaited one server after another with the SDK's 60 s limit, and every
 * tool check waited for the load.
 */
export const MCP_PROMPT_LOAD_TIMEOUT_MS = 5_000;

/** A server's prompts as the config load reads them. */
export interface PromptSource {
  name: string;
  /** Reconnecting inside its grace: offered as it was, not asked */
  held?: boolean;
  prompts: { name: string }[];
}

/** The last text each prompt gave, by server and prompt */
export type PromptTextCache = Map<string, string | undefined>;

const key = (server: string, prompt: string) =>
  JSON.stringify([server, prompt]);

const NO_ANSWER = Symbol("no answer");

/**
 * The text of every prompt of the given servers, asked of all servers at
 * once, each answer bounded by `timeoutMs`. A server that is held
 * (reconnecting) is not asked; it and a server that does not answer in time
 * give the text they gave last time, so the slash commands do not change
 * while a server comes back.
 */
export async function loadMcpPromptContents(
  servers: PromptSource[],
  fetchText: (server: string, prompt: string) => Promise<string | undefined>,
  cache: PromptTextCache,
  timeoutMs: number = MCP_PROMPT_LOAD_TIMEOUT_MS,
): Promise<(server: string, prompt: string) => string | undefined> {
  await Promise.all(
    servers.flatMap((server) =>
      server.held
        ? []
        : server.prompts.map(async (prompt) => {
            const k = key(server.name, prompt.name);
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<typeof NO_ANSWER>((resolve) => {
              timer = setTimeout(() => resolve(NO_ANSWER), timeoutMs);
            });
            try {
              const text = await Promise.race([
                fetchText(server.name, prompt.name),
                late,
              ]);
              if (text === NO_ANSWER) {
                console.warn(
                  `MCP server ${server.name} did not send prompt ${prompt.name} within ${Math.round(timeoutMs / 1000)} s; its last text is kept`,
                );
                return;
              }
              cache.set(k, text);
            } catch (error) {
              console.warn(
                `Failed to fetch MCP prompt content for ${prompt.name} from server ${server.name}:`,
                error,
              );
              // Keep the last text, or none: the UI shows a fallback
            } finally {
              clearTimeout(timer);
            }
          }),
    ),
  );
  return (server, prompt) => cache.get(key(server, prompt));
}
