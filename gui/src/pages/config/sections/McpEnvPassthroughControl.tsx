import type {
  McpEnvPassthroughResponse,
  McpEnvVariable,
} from "core/config/mcpWizard/envPassthrough";
import { useCallback, useContext, useEffect, useState } from "react";
import { Button, Fold } from "../../../components/ui";
import { IdeMessengerContext } from "../../../context/IdeMessenger";

/*
  Settings, MCP servers, "Standard variables": the editor variables the
  person's own local servers are given (`mcpEnvPassthrough` in config.yaml).
  Three states: not set (the built-in list), a list of their own, and none.
  Names only; no value ever reaches this page.
*/

type Choice = "unset" | "own" | "none";

const names = (list: McpEnvVariable[]) => list.map((v) => v.name);

const savedChoice = (state: McpEnvPassthroughResponse): Choice =>
  state.own === null ? "unset" : state.own.length ? "own" : "none";

export function envPassthroughSummary(
  state: McpEnvPassthroughResponse,
): string {
  if (state.problem) return state.problem;
  if (state.own === null) {
    return `Not set: your own local servers are given the built-in list of ${state.builtIn.length} variables, where the editor has them.`;
  }
  return state.own.length
    ? `Set by you: ${names(state.own).join(", ")}`
    : "Set by you: pass none. Your own local servers are given no standard variable.";
}

function VariableList({ variables }: { variables: McpEnvVariable[] }) {
  return (
    <ul
      className="m-0 flex list-none flex-wrap gap-x-3 gap-y-0.5 p-0 text-2xs"
      data-testid="mcp-env-names"
    >
      {variables.map((v) => (
        <li key={v.name} className="min-w-0 break-all">
          <span className="font-mono">{v.name}</span>{" "}
          <span className="text-description">{v.set ? "set" : "not set"}</span>
        </li>
      ))}
    </ul>
  );
}

const OPTIONS: { choice: Choice; label: string; effect: string }[] = [
  {
    choice: "unset",
    label: "Not set",
    effect:
      "The built-in list is used, and follows it when an update changes it. Nothing is written in your config.",
  },
  {
    choice: "own",
    label: "My own list",
    effect: "Only the variables you list, in place of the built-in ones.",
  },
  {
    choice: "none",
    label: "Pass none",
    effect: "No standard variable is passed.",
  },
];

export function McpEnvPassthroughControl({
  reloadKey,
}: {
  /** A change reads the file again, such as after it was edited by hand. */
  reloadKey?: string;
}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const [state, setState] = useState<McpEnvPassthroughResponse>();
  /** The list being typed; undefined while nothing is being changed. */
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    const res = await ideMessenger.request("mcp/getEnvPassthrough", undefined);
    if (res.status === "success") setState(res.content);
  }, [ideMessenger]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  if (!state) return null;

  const save = async (next: string[] | null) => {
    setError(undefined);
    setSaving(true);
    try {
      const res = await ideMessenger.request("mcp/setEnvPassthrough", {
        names: next,
      });
      if (res.status !== "success") throw new Error(String(res.error));
      if (!res.content.ok) {
        setError(res.content.error);
        return;
      }
      await load();
      setDraft(undefined);
    } catch {
      setError("Not saved: the editor did not answer.");
    } finally {
      setSaving(false);
    }
  };

  const saved = savedChoice(state);
  const chosen = draft === undefined ? saved : "own";
  const text = draft ?? names(state.own ?? []).join("\n");
  const typed = text.split(/[\s,]+/).filter(Boolean);

  const choose = (choice: Choice) => {
    setError(undefined);
    if (choice === "own") {
      // Written only on Save; starts from what is in use
      const from = state.own?.length ? state.own : state.builtIn;
      setDraft(names(from).join("\n"));
      return;
    }
    setDraft(undefined);
    if (choice !== saved) void save(choice === "unset" ? null : []);
  };

  return (
    <Fold
      id="mcp-standard-vars"
      title="Standard variables"
      summary={envPassthroughSummary(state)}
      tone={state.problem ? "warning" : undefined}
    >
      <div className="flex min-w-0 flex-col gap-3 text-xs">
        <p className="m-0 text-description">
          Variables of the editor that your own local MCP servers are given,
          such as proxy, certificate, locale and cache settings. Servers that
          came with a folder get none of them. PATH, HOME and the other basics
          are given either way. Only names are shown here, never values.
        </p>

        {!state.problem && (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-medium">
              {state.own === null ? "The built-in list" : "Your list"}
              {state.own?.length === 0 ? " is empty" : ""}
            </span>
            <VariableList variables={state.own ?? state.builtIn} />
            <span className="text-2xs text-description">
              "set" means the editor has the variable, so a server gets it.
            </span>
          </div>
        )}

        <fieldset
          className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
          disabled={saving || !!state.problem}
        >
          <legend className="sr-only">Which variables are passed</legend>
          {OPTIONS.map((o) => (
            <label
              key={o.choice}
              className="flex cursor-pointer items-start gap-2"
            >
              <input
                type="radio"
                name="mcp-env-passthrough"
                className="mt-0.5"
                aria-label={o.label}
                checked={!state.problem && chosen === o.choice}
                onChange={() => choose(o.choice)}
              />
              <span>
                <span className="font-semibold">{o.label}</span>
                <span className="block text-description">{o.effect}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {!state.problem && chosen === "own" && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="mcp-env-list" className="font-medium">
              Variable names, one per line
            </label>
            <textarea
              id="mcp-env-list"
              className="box-border w-full min-w-0 rounded border border-solid border-border bg-input px-2 py-1 font-mono text-xs text-input-foreground"
              rows={8}
              spellCheck={false}
              value={text}
              onChange={(e) => setDraft(e.target.value)}
            />
            <p className="m-0 text-2xs text-description">
              Every local server of your own gets these. For a token, name it on
              the one server that needs it instead.
              {typed.length === 0 &&
                " The list is empty: to pass nothing, choose Pass none."}
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                className="my-0"
                disabled={saving || draft === undefined || !typed.length}
                onClick={() => void save(typed)}
              >
                Save list
              </Button>
              {draft !== undefined && (
                <Button
                  variant="outline"
                  size="sm"
                  className="my-0"
                  onClick={() => {
                    setDraft(undefined);
                    setError(undefined);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>
        )}

        {error && (
          <p className="m-0 break-words text-error" role="alert">
            {error}
          </p>
        )}
        <p className="m-0 text-2xs break-words text-description">
          Saved in {state.file}. A running server of yours is started again when
          this changes what it is given.
        </p>
      </div>
    </Fold>
  );
}
