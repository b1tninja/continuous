import { useId } from "react";

import {
  passthroughNames,
  PROXY_VARS,
  serverGets,
  type McpForm,
} from "./mcpDialogForm";

const input =
  "min-h-6 w-full min-w-0 rounded border border-solid border-border bg-input px-2 py-1 font-mono text-xs text-input-foreground";
const help = "m-0 text-2xs break-words text-description";
const link =
  "cursor-pointer border-0 bg-transparent p-0 text-2xs text-link underline";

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

/** The environment and certificate settings of a local server. */
export function LocalEnvFields({
  form,
  update,
  inherited,
}: {
  form: McpForm;
  update: (patch: Partial<McpForm>) => void;
  inherited: string[];
}) {
  const caId = useId();
  const missing = PROXY_VARS.filter(
    (name) => !passthroughNames(form).includes(name),
  );
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <TextSetting
          label="Your environment variables to pass on"
          value={form.passthrough}
          unset="Not set: your variables such as HTTPS_PROXY or SSL_CERT_FILE do not reach the server."
          set="Their current values are read each time the server starts. Nothing is copied into the file."
          onChange={(passthrough) => update({ passthrough })}
        />
        {missing.length > 0 && (
          <button
            type="button"
            className={`${link} self-start`}
            onClick={() =>
              update({
                passthrough: [...passthroughNames(form), ...missing].join(", "),
              })
            }
          >
            Add the proxy variables
          </button>
        )}
      </div>
      <TextSetting
        label="Environment file"
        value={form.envFile}
        unset="Not set: no file is read."
        set="Read each time the server starts. A relative path is looked up from the working directory. A variable set in this form wins."
        onChange={(envFile) => update({ envFile })}
      />
      <TextSetting
        label="CA bundle (PEM file)"
        value={form.caBundlePath}
        unset="Not set: the server uses its own certificate authorities."
        set="Given to the server in the usual variables. Python and curl then trust only what is in this file, so include every authority the server needs; Node adds it to its own."
        onChange={(caBundlePath) => update({ caBundlePath })}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={caId} className="text-xs font-medium">
          System certificate store (Node servers)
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
            : "Only Node servers read this. Python servers need a CA bundle."}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5" data-testid="mcp-gets">
        <span className="text-xs font-medium">The server gets</span>
        {serverGets(form, inherited).map((line) => (
          <p key={line} className={help}>
            {line}
          </p>
        ))}
      </div>
    </>
  );
}
