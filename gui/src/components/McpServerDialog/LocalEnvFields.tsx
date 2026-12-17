import { useId, useState, type ReactNode } from "react";

import {
  passthroughNames,
  serverGets,
  usesNodeProxy,
  withNodeProxy,
  type McpForm,
} from "./mcpDialogForm";

const input =
  "min-h-6 w-full min-w-0 rounded border border-solid border-border bg-input px-2 py-1 font-mono text-xs text-input-foreground";
const help = "m-0 text-2xs break-words text-description";

function TextSetting({
  label,
  value,
  unset,
  set,
  onChange,
}: {
  label: string;
  value: string;
  /** What happens while it is empty. */
  unset: string;
  set: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <input
        id={id}
        className={input}
        value={value}
        spellCheck={false}
        aria-describedby={`${id}-help`}
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}-help`} className={help}>
        {value.trim() ? set : unset}
      </p>
    </div>
  );
}

/**
 * One folded group of settings. The line beside its name says what is set, so
 * nothing the person chose is hidden by the fold.
 */
export function SettingsGroup({
  title,
  summary,
  openSignal = 0,
  children,
}: {
  title: string;
  summary: string;
  /** A new, higher number opens the group. */
  openSignal?: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  if (openSignal > seen) {
    setSeen(openSignal);
    setOpen(true);
  }
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="min-w-0"
    >
      <summary className="min-h-6 cursor-pointer text-xs font-medium">
        {title}
        <span className="font-normal text-description"> · {summary}</span>
      </summary>
      <div className="flex min-w-0 flex-col gap-3 pt-2 pl-2">{children}</div>
    </details>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function environmentSummary(form: McpForm): string {
  const parts = [
    form.standardVars ? "" : "standard variables off",
    passthroughNames(form).length
      ? count(passthroughNames(form).length, "variable") + " passed on"
      : "",
    form.envFile.trim() ? "environment file" : "",
  ].filter(Boolean);
  return parts.join(", ") || "nothing set";
}

export function networkSummary(form: McpForm): string {
  const parts = [
    usesNodeProxy(form) ? "Node uses the proxy" : "",
    form.caBundlePath.trim() ? "CA bundle" : "",
    form.systemCa ? `system store ${form.systemCa}` : "",
  ].filter(Boolean);
  return parts.join(", ") || "nothing set";
}

interface FieldsProps {
  form: McpForm;
  update: (patch: Partial<McpForm>) => void;
}

/** Which variables a local server is given. */
export function EnvironmentFields({
  form,
  update,
  inherited,
  standard,
}: FieldsProps & {
  inherited: string[];
  standard: { name: string; set: boolean }[];
}) {
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <label className="flex min-h-6 items-start gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={form.standardVars}
            onChange={(e) => update({ standardVars: e.target.checked })}
          />
          <span>Pass the standard variables</span>
        </label>
        <p className={help}>
          Proxy, certificate, locale and cache variables, to your own servers
          only: {standard.map((v) => v.name).join(", ") || "none listed"}.
          Change the list in Settings, MCP servers, under Standard variables.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <TextSetting
          label="Your environment variables to pass on"
          value={form.passthrough}
          unset="Not set: no variable beyond the ones listed under The server gets."
          set="Their current values are read each time the server starts. Nothing is copied into the file."
          onChange={(passthrough) => update({ passthrough })}
        />
      </div>
      <TextSetting
        label="Environment file"
        value={form.envFile}
        unset="Not set: no file is read."
        set="Read each time the server starts. A relative path is looked up from the working directory. A variable set in this form wins."
        onChange={(envFile) => update({ envFile })}
      />
      <div className="flex min-w-0 flex-col gap-0.5" data-testid="mcp-gets">
        <span className="text-xs font-medium">The server gets</span>
        {serverGets(form, inherited, standard).map((line) => (
          <p key={line} className={help}>
            {line}
          </p>
        ))}
      </div>
    </>
  );
}

/**
 * How a server reaches the network. A local one also gets the proxy switch
 * for Node; a remote one is connected by this app, so the two certificate
 * settings are the whole of it.
 */
export function NetworkFields({
  form,
  update,
  remote = false,
}: FieldsProps & { remote?: boolean }) {
  const caId = useId();
  return (
    <>
      {!remote && (
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex min-h-6 items-start gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={usesNodeProxy(form)}
              onChange={(e) =>
                update({ env: withNodeProxy(form.env, e.target.checked) })
              }
            />
            <span>Use the proxy in Node (sets NODE_USE_ENV_PROXY=1)</span>
          </label>
          <p className={help}>
            Off unless you turn it on. Without it, Node's own fetch ignores the
            proxy variables.
          </p>
        </div>
      )}
      <TextSetting
        label="CA bundle (PEM file)"
        value={form.caBundlePath}
        unset={
          remote
            ? "Not set: only the built-in and system authorities are trusted."
            : "Not set: the server uses its own certificate authorities."
        }
        set={
          remote
            ? "Trusted for the connection to this server and its sign-in, in addition to the built-in authorities and the system store."
            : "Given to the server in the usual variables. Python and curl then trust only what is in this file, so include every authority the server needs; Node adds it to its own."
        }
        onChange={(caBundlePath) => update({ caBundlePath })}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={caId} className="text-xs font-medium">
          {remote
            ? "System certificate store"
            : "System certificate store (Node servers)"}
        </label>
        <select
          id={caId}
          className={input}
          value={form.systemCa}
          aria-describedby={`${caId}-help`}
          onChange={(e) =>
            update({ systemCa: e.target.value as McpForm["systemCa"] })
          }
        >
          <option value="">Not set</option>
          <option value="on">Use it</option>
          <option value="off">Do not use it</option>
        </select>
        <p id={`${caId}-help`} className={help}>
          {form.systemCa === ""
            ? "Not set: your global request options apply; without one it is used on Windows and macOS."
            : remote
              ? "Applies to the connection to this server and its sign-in."
              : "Only Node servers read this. Python servers need a CA bundle."}
        </p>
      </div>
    </>
  );
}
