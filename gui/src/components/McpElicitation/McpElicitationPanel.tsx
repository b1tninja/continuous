import { XMarkIcon } from "@heroicons/react/24/outline";
import type { ElicitField } from "core/context/mcp/mcpElicitationForm";
import type { McpElicitRequest } from "core/context/mcp/mcpElicitationIde";
import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { mcpElicitationQueue } from "../../util/mcpElicitationQueue";
import StyledMarkdownPreview from "../StyledMarkdownPreview";
import {
  answerFromValues,
  defaultText,
  initialValues,
  isSecret,
  type FormValues,
} from "./elicitationForm";

const INPUT =
  "box-border w-full min-w-0 rounded border border-solid border-border bg-input px-1 py-0.5 text-xs text-foreground placeholder:text-description-muted";
const BUTTON =
  "cursor-pointer rounded border border-solid border-border bg-transparent px-1.5 py-0.5 text-xs text-foreground hover:bg-input disabled:cursor-default disabled:opacity-50";
const PRIMARY =
  "cursor-pointer rounded border border-solid border-transparent bg-primary px-1.5 py-0.5 text-xs text-primary-foreground hover:brightness-125";

/** The limits a field puts on an answer, as one line of help. */
function limitsText(field: ElicitField): string | undefined {
  const parts: string[] = [];
  if (field.kind === "integer") parts.push("a whole number");
  if (field.kind === "number") parts.push("a number");
  if (field.minimum !== undefined && field.maximum !== undefined) {
    parts.push(`${field.minimum} to ${field.maximum}`);
  } else if (field.minimum !== undefined) {
    parts.push(`at least ${field.minimum}`);
  } else if (field.maximum !== undefined) {
    parts.push(`at most ${field.maximum}`);
  }
  if (field.minLength !== undefined && field.maxLength !== undefined) {
    parts.push(`${field.minLength} to ${field.maxLength} characters`);
  } else if (field.minLength !== undefined) {
    parts.push(`at least ${field.minLength} characters`);
  } else if (field.maxLength !== undefined) {
    parts.push(`at most ${field.maxLength} characters`);
  }
  return parts.length > 0 ? parts.join(", ") : undefined;
}

function FieldControl({
  field,
  id,
  value,
  describedBy,
  invalid,
  onChange,
  onBlur,
}: {
  field: ElicitField;
  id: string;
  value: string | string[];
  describedBy: string;
  invalid: boolean;
  onChange: (value: string | string[]) => void;
  onBlur: () => void;
}) {
  const common = {
    "data-field": field.name,
    "aria-required": field.required || undefined,
    "aria-invalid": invalid || undefined,
    "aria-describedby": describedBy,
    onBlur,
  } as const;

  if (field.kind === "multienum") {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-col gap-0.5">
        {(field.options ?? []).map((option, i) => (
          <label key={option.value} className="flex items-center gap-1">
            <input
              type="checkbox"
              id={i === 0 ? id : undefined}
              data-field={i === 0 ? field.name : undefined}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              checked={chosen.includes(option.value)}
              onBlur={onBlur}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...chosen, option.value]
                    : chosen.filter((v) => v !== option.value),
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  }

  if (field.kind === "boolean" || field.kind === "enum") {
    const options =
      field.kind === "boolean"
        ? [
            { value: "true", label: "Yes" },
            { value: "false", label: "No" },
          ]
        : (field.options ?? []);
    return (
      <select
        id={id}
        {...common}
        className={INPUT}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Unspecified</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  const secret = isSecret(field);
  return (
    <input
      id={id}
      {...common}
      className={INPUT}
      type={secret ? "password" : "text"}
      inputMode={
        field.kind === "number"
          ? "decimal"
          : field.kind === "integer"
            ? "numeric"
            : undefined
      }
      autoComplete="off"
      spellCheck={false}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** One server's form: its message, its fields, Submit and Decline. */
export function McpElicitationForm({
  request,
  waiting,
  onRespond,
}: {
  request: McpElicitRequest;
  /** Other forms queued behind this one */
  waiting: number;
  onRespond: (
    response:
      | { action: "accept"; content: Record<string, unknown> }
      | { action: "decline" | "cancel" },
  ) => void;
}) {
  const { requestId, server, message, fields } = request;
  // A form with a field that cannot be shown: the message and Decline only
  const incomplete = request.complete === false;
  const confirmation = !incomplete && fields.length === 0;
  const [values, setValues] = useState<FormValues>(() => initialValues(fields));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const { errors, content } = answerFromValues(fields, values);

  // The first field has the focus, so the person can type at once
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("[data-field]")?.focus();
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const firstBad = fields.find((f) => errors[f.name]);
    if (firstBad) {
      setAttempted(true);
      formRef.current
        ?.querySelector<HTMLElement>(
          `[data-field="${CSS.escape(firstBad.name)}"]`,
        )
        ?.focus();
      return;
    }
    onRespond({ action: "accept", content });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onRespond({ action: "cancel" });
    }
  };

  const headingId = `${requestId}-heading`;
  return (
    <form
      ref={formRef}
      noValidate
      aria-labelledby={headingId}
      data-testid="mcp-elicitation-form"
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-col gap-1"
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <div id={headingId} className="font-medium text-foreground">
            {server} asks you
          </div>
          {message && (
            <div
              data-testid="mcp-elicitation-message"
              className="break-words text-description"
            >
              {/* Markdown through the chat's own renderer: no raw HTML */}
              <StyledMarkdownPreview
                source={message}
                useParentBackgroundColor
              />
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="Dismiss without answering"
          title="Dismiss without answering (Escape)"
          data-testid="mcp-elicitation-dismiss"
          className="cursor-pointer border-none bg-transparent p-0 text-description hover:text-foreground"
          onClick={() => onRespond({ action: "cancel" })}
        >
          <XMarkIcon className="h-3 w-3" />
        </button>
      </div>

      {fields.map((field) => {
        const id = `${requestId}-${field.name}`;
        const error =
          attempted || touched[field.name] ? errors[field.name] : undefined;
        const fallback = defaultText(field);
        const limits = limitsText(field);
        const secret = isSecret(field);
        const hint = `${id}-hint`;
        const errorId = `${id}-error`;
        const Wrapper = field.kind === "multienum" ? "fieldset" : "div";
        const Title = field.kind === "multienum" ? "legend" : "label";
        return (
          <Wrapper
            key={field.name}
            data-testid={`mcp-elicitation-field-${field.name}`}
            className="m-0 flex min-w-0 flex-col gap-0.5 border-none p-0"
          >
            <Title
              {...(field.kind === "multienum" ? {} : { htmlFor: id })}
              className="p-0 text-foreground"
            >
              {field.title}
              {field.required && (
                <span
                  aria-hidden="true"
                  data-testid="mcp-elicitation-required"
                  className="text-error"
                >
                  {" "}
                  *
                </span>
              )}
              {!field.required && (
                <span className="text-description-muted"> (optional)</span>
              )}
            </Title>
            {field.description && (
              <div className="break-words text-description">
                {field.description}
              </div>
            )}
            <FieldControl
              field={field}
              id={id}
              value={values[field.name]}
              invalid={!!error}
              describedBy={error ? `${hint} ${errorId}` : hint}
              onChange={(v) =>
                setValues((prev) => ({ ...prev, [field.name]: v }))
              }
              onBlur={() =>
                setTouched((prev) => ({ ...prev, [field.name]: true }))
              }
            />
            <div id={hint} className="text-2xs text-description-muted">
              {secret
                ? "Secret: never pre-filled."
                : `Default: ${fallback ?? "unspecified"}.`}
              {limits ? ` ${limits[0].toUpperCase()}${limits.slice(1)}.` : ""}
            </div>
            {error && (
              <div id={errorId} role="alert" className="break-words text-error">
                {error}
              </div>
            )}
          </Wrapper>
        );
      })}

      {incomplete && (
        <div
          data-testid="mcp-elicitation-incomplete"
          className="text-2xs text-description-muted"
        >
          This question has a field that cannot be shown here, so it can only be
          declined.
        </div>
      )}
      {!incomplete && !confirmation && (
        <div className="text-2xs text-description-muted">
          <span aria-hidden="true">* </span>
          Required. Your answers go to {server}.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {!incomplete && (
          <button
            type="submit"
            data-testid="mcp-elicitation-submit"
            className={PRIMARY}
          >
            {confirmation ? "Accept" : "Submit"}
          </button>
        )}
        <button
          type="button"
          data-testid="mcp-elicitation-decline"
          className={BUTTON}
          onClick={() => onRespond({ action: "decline" })}
        >
          Decline
        </button>
        {waiting > 0 && (
          <span
            data-testid="mcp-elicitation-waiting"
            className="text-2xs text-description-muted"
          >
            {waiting} more waiting
          </span>
        )}
      </div>
    </form>
  );
}

/**
 * The form an MCP server asks the person to fill in, above the chat's input
 * where the other questions appear. It shows the oldest request; the rest wait
 * behind it. The always-mounted listener tells core it is queued
 * (`mcp/elicit/ack`); an answer, a decline or a dismissal goes back as
 * `mcp/elicit/answer`. Without a request
 * it renders nothing.
 */
export function McpElicitationPanel() {
  const ideMessenger = useContext(IdeMessengerContext);
  const queue = useSyncExternalStore(
    mcpElicitationQueue.subscribe,
    mcpElicitationQueue.getSnapshot,
  );
  const current = queue[0];
  if (!current) return null;

  return (
    <div
      data-testid="mcp-elicitation"
      role="region"
      aria-label={`${current.server} asks you a question`}
      className="mx-1 mb-1 box-border flex max-h-[60vh] min-h-0 shrink overflow-y-auto rounded border border-solid border-link px-2 py-1 text-xs"
    >
      <McpElicitationForm
        key={current.requestId}
        request={current}
        waiting={queue.length - 1}
        onRespond={(response) => {
          ideMessenger.post("mcp/elicit/answer", {
            requestId: current.requestId,
            response,
          });
          mcpElicitationQueue.remove(current.requestId);
        }}
      />
    </div>
  );
}
