import type { McpProbeResult, ProbeHint } from "./probeMcpServer";
import { describeToolCost, toolCostNote } from "./toolCost";

/*
  What the dialog says after "Test": the probe's answer in plain words. Pure
  and free of Node imports, so the webview uses it as it is.
*/

/** The answer of `mcp/probe`, as far as this file reads it. */
export type ProbeAnswer =
  | { ran: true; result: McpProbeResult }
  | { ran: false; reason: string; error: string; missing?: string[] };

export interface ProbeOutcome {
  tone: "success" | "warning" | "error";
  /** One sentence. */
  headline: string;
  /** More sentences, most useful first. */
  details: string[];
  /** The server's own name and version, when it connected. */
  server?: string;
  counts?: { tools: number; prompts: number; resources: number };
  /** What the tools cost on every request, when there are any. */
  costLine?: string;
  toolNames: string[];
  /** Tools whose description reads like instructions to the model. */
  flaggedTools: string[];
  /** The last lines the server wrote before it stopped. */
  stderr: string[];
  /** Pages that help, opened by the person. */
  links: { text: string; href: string }[];
  /** Changes the form can make for the person; none is made without a press. */
  fixes?: ProbeFix[];
}

export interface ProbeFix {
  id: "ca-bundle" | "node-proxy" | "find-in-folder";
  /** The button. */
  label: string;
  /** Why it is offered. */
  why: string;
}

const CERTIFICATE =
  /CERTIFICATE_VERIFY_FAILED|certificate verify failed|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|self[- ]signed certificate|unable to get local issuer|invalid peer certificate|UnknownIssuer/i;
const NETWORK =
  /ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|ConnectTimeoutError|fetch failed/i;
const NODE_LAUNCHERS =
  /(^|[\\/])(node|npx|npm|pnpm|yarn|bunx?)(\.(exe|cmd))?$/i;

/** What is known about the form besides the probe's answer. */
export interface ProbeContext {
  command?: string;
  /** A proxy variable is among those the server is given. */
  proxySet?: boolean;
  /** `NODE_USE_ENV_PROXY=1` is already set for it. */
  nodeProxyOn?: boolean;
}

/** Fixes for a local server that failed, from what it wrote before stopping. */
function fixesFor(
  said: string,
  notFound: boolean,
  ctx: ProbeContext,
): ProbeFix[] {
  const fixes: ProbeFix[] = [];
  if (CERTIFICATE.test(said)) {
    fixes.push({
      id: "ca-bundle",
      label: "Set a CA bundle",
      why: "The server did not trust a certificate, as behind a proxy that inspects TLS.",
    });
  }
  if (
    NETWORK.test(said) &&
    ctx.proxySet &&
    !ctx.nodeProxyOn &&
    NODE_LAUNCHERS.test(ctx.command ?? "")
  ) {
    fixes.push({
      id: "node-proxy",
      label: "Use the proxy in Node",
      why: "The network call failed, you have a proxy set, and Node ignores it unless told.",
    });
  }
  if (notFound) {
    fixes.push({
      id: "find-in-folder",
      label: "Look in the project folder",
      why: "The command may be installed only in the project, such as in its .venv.",
    });
  }
  return fixes;
}

/** Above this many tokens a request, the cost is pointed out (MCPW21). */
export const TOOL_TOKENS_NOTE_ABOVE = 2000;

function costLine(tokens: number | undefined): string[] {
  if (!tokens) return [];
  const about = `Its tool definitions add about ${tokens.toLocaleString("en-US")} tokens to a request.`;
  return [
    tokens > TOOL_TOKENS_NOTE_ABOVE
      ? `${about} That is a lot: consider turning off tools you will not use.`
      : about,
  ];
}

const seconds = (ms: number) => {
  const s = Math.round(ms / 100) / 10;
  return `${s} second${s === 1 ? "" : "s"}`;
};

const NOT_FOUND = new Set<ProbeHint["code"]>([
  "command-not-found",
  "install-node",
  "install-uv",
  "install-docker",
]);

/** `HTTP 404` and the like, from the error text. */
export function httpStatusIn(errors: string[]): number | undefined {
  for (const e of errors) {
    const m =
      /\bHTTP (\d{3})\b/i.exec(e) ??
      /\bstatus(?: code)?:? (\d{3})\b/i.exec(e) ??
      /\((\d{3})\)/.exec(e);
    if (m) {
      const n = Number(m[1]);
      if (n >= 300 && n <= 599) return n;
    }
  }
  return undefined;
}

const HTTP_MEANING: Record<number, string> = {
  401: "the server wants a key or a sign-in",
  403: "the server refused this key or account",
  404: "nothing answers at this address, so check the URL",
  405: "the address is not an MCP endpoint, so check the URL",
  429: "the server is limiting requests, so wait and try again",
  500: "the server had an error of its own",
  502: "a gateway in front of the server had an error",
  503: "the server is not available right now",
};

const empty = {
  toolNames: [] as string[],
  flaggedTools: [] as string[],
  stderr: [] as string[],
  links: [] as { text: string; href: string }[],
};

export function describeProbe(
  answer: ProbeAnswer,
  ctx: ProbeContext = {},
): ProbeOutcome {
  if (!answer.ran) {
    return {
      tone: answer.reason === "untrusted" ? "warning" : "error",
      headline: answer.error,
      details: answer.missing?.length
        ? [`Fill in: ${answer.missing.join(", ")}.`]
        : [],
      ...empty,
    };
  }
  const r = answer.result;
  const links = r.hints
    .filter((h) => h.link)
    .map((h) => ({ text: "How to install it", href: h.link! }));
  if (r.ok) {
    const counts = {
      tools: r.tools.length,
      prompts: r.prompts.length,
      resources: r.resources.length,
    };
    const flagged = r.tools
      .filter((t) => t.instructionLike.length > 0)
      .map((t) => t.name);
    return {
      tone: flagged.length ? "warning" : "success",
      headline: `Connected in ${seconds(r.durationMs)}.`,
      details: [
        ...r.hints.map((h) => h.text),
        ...costLine(r.toolTokens),
        ...(toolCostNote(counts.tools) ? [toolCostNote(counts.tools)] : []),
        ...(flagged.length
          ? [
              `Read ${flagged.length === 1 ? "this tool's description" : "these tools' descriptions"} before you approve: ${flagged.join(", ")}. The text reads like instructions to the model.`,
            ]
          : []),
      ],
      ...(r.server
        ? {
            server: r.server.version
              ? `${r.server.name} ${r.server.version}`
              : r.server.name,
          }
        : {}),
      counts,
      ...(counts.tools > 0 ? { costLine: describeToolCost(counts.tools) } : {}),
      toolNames: r.tools.map((t) => t.name),
      flaggedTools: flagged,
      stderr: [],
      links,
    };
  }

  const details: string[] = [];
  let headline: string;
  const notFound = r.hints.find((h) => NOT_FOUND.has(h.code));
  const status = httpStatusIn(r.errors);
  if (r.status === "timeout") {
    headline = `Timed out after ${seconds(r.timeoutMs)}.`;
  } else if (notFound) {
    headline = ctx.command
      ? `Command not found: ${ctx.command}`
      : "The command was not found.";
    if (r.pathSearched?.length) {
      details.push(
        `Looked in the ${r.pathSearched.length} folder${r.pathSearched.length === 1 ? "" : "s"} of the PATH the editor has: ${r.pathSearched.join(", ")}`,
      );
    }
  } else if (r.needsSignIn) {
    headline = "The server answered, and it needs a key or a sign-in.";
  } else if (status !== undefined) {
    const meaning = HTTP_MEANING[status];
    headline = meaning
      ? `The server answered HTTP ${status}: ${meaning}.`
      : `The server answered HTTP ${status}.`;
  } else if (r.transport === "stdio") {
    headline = "The server started but did not connect.";
  } else {
    headline = "Could not connect to the server.";
  }
  for (const h of r.hints) details.push(h.text);
  // The raw error last: it is the least plain, and sometimes the only clue
  for (const e of r.errors) {
    const first = e.split("\n")[0].trim();
    if (first && !details.includes(first)) details.push(first);
  }
  const fixes =
    r.transport === "stdio"
      ? fixesFor(
          [...r.errors, ...r.stderr.lines].join("\n"),
          notFound?.code === "command-not-found",
          ctx,
        )
      : [];
  return {
    ...(fixes.length ? { fixes } : {}),
    tone: "error",
    headline,
    details,
    toolNames: [],
    flaggedTools: [],
    stderr: r.stderr.lines,
    links,
  };
}
