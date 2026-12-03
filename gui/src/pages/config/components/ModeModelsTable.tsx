import type { ModeReasoningEffort } from "core";
import { useContext, useEffect, useMemo, useState } from "react";
import { Button, Card } from "../../../components/ui";
import { IdeMessengerContext } from "../../../context/IdeMessenger";
import { useModelCatalog } from "../../../hooks/useModelCatalog";
import { useAppSelector } from "../../../redux/hooks";
import {
  advancedInUse,
  ADVANCED_MODES,
  buildUpdate,
  draftFromConfig,
  hasChanges,
  isTurnMode,
  ModeDrafts,
  planActDiffer,
  setEffort,
  setPrompt,
  setTail,
  TABLE_MODES,
  TableMode,
} from "../../../util/modeModelsDraft";
import {
  EFFORT_NOT_SET,
  promptNotSetLabel,
  reminderNotSetLabel,
} from "../../../util/modeNotSet";
import { MODE_FALLBACK_HINT, MODE_LABEL, ModeCell } from "./ModeCell";

const EFFORTS: { value: ModeReasoningEffort | ""; label: string }[] = [
  // What it means is the same for every mode: the text above the table says it
  { value: "", label: "Not set" },
  { value: "off", label: "Off" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

/**
 * The two built-in turn texts; prompt blocks from config.yaml follow them.
 * The empty choice comes first, labelled with what it does for the mode.
 */
const PROMPT_PROFILES: { value: string; label: string }[] = [
  { value: "full", label: "Full" },
  { value: "short", label: "Short" },
];

/** The select's value for "a text of my own": the text lives in the input below. */
const TAIL_TEXT = "text";
const TAILS: { value: string; label: string }[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
  { value: TAIL_TEXT, label: "Text..." },
];

/** Which option of the Reminder select a draft's `tail` is. */
function tailOption(tail: string | undefined): string {
  if (tail === undefined) return "";
  if (tail === "on" || tail === "off") return tail;
  return TAIL_TEXT;
}

/** The one column that stands for Plan and Act while the switch is off. */
const PLAN_ACT_LABEL = "Plan and Act";

const SELECT_CLASS =
  "rounded-sm border border-command-border bg-input px-1 py-0.5 text-xs";

type Status =
  { kind: "idle" } | { kind: "saving" } | { kind: "error"; message: string };

/**
 * Choose which chat models each mode offers (`modeModels.<mode>.models`), a
 * default per mode, one model each for Loop items, re-plans and subagents,
 * and a reasoning effort. Edits stay in a draft until Save, which writes
 * config.yaml with comments kept.
 */
export function ModeModelsTable() {
  const ideMessenger = useContext(IdeMessengerContext);
  const config = useAppSelector((state) => state.config.config);
  // The config's chat models, then catalog models (models.yaml) it does
  // not list yet: a mode can offer those too, and the config gets them
  const catalog = useModelCatalog();
  const models = useMemo(() => {
    const titles = new Set(config.modelsByRole.chat.map((m) => m.title));
    return [
      ...config.modelsByRole.chat.map((m) => ({ title: m.title })),
      ...catalog
        .filter((c) => !titles.has(c.ref))
        .map((c) => ({ title: c.ref })),
    ];
  }, [config.modelsByRole.chat, catalog]);

  // Prompt blocks (`prompts:` in config.yaml) reach the GUI as slash commands;
  // their names are the Prompt options after the two built-in texts
  const promptBlocks = useMemo(
    () =>
      config.slashCommands
        .filter((c) => c.source === "yaml-prompt-block")
        .map((c) => c.name),
    [config.slashCommands],
  );

  // What config.yaml says now. The draft resets when it changes underneath us
  // (a save, a reload, or an edit made in the file).
  const loaded = useMemo(() => draftFromConfig(config), [config.modeModels]);
  const [draft, setDraft] = useState<ModeDrafts>(loaded);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  useEffect(() => setDraft(loaded), [loaded]);

  // Off by default. Plan and Agent that differ in the config keep the switch
  // on and locked, and a use behind Advanced that holds a choice keeps
  // Advanced open: nothing the person set is hidden.
  const [splitChosen, setSplitChosen] = useState(false);
  const [advancedChosen, setAdvancedChosen] = useState(false);
  const split = splitChosen || planActDiffer(draft);
  const advanced = advancedChosen || advancedInUse(draft);
  const columns = TABLE_MODES.filter(
    (mode) =>
      (mode !== "plan" || split) &&
      (!ADVANCED_MODES.includes(mode) || advanced),
  );

  const update = useMemo(() => buildUpdate(loaded, draft), [loaded, draft]);
  const dirty = hasChanges(update);

  if (models.length === 0) return null;

  // With the switch off the Agent column also writes Plan, so the two stay
  // the same until the person turns the switch on
  function edit(mode: TableMode, next: ModeDrafts[TableMode]) {
    setDraft((d) =>
      mode === "agent" && !split
        ? { ...d, plan: next, agent: next }
        : { ...d, [mode]: next },
    );
  }
  const columnLabel = (mode: TableMode) =>
    mode === "agent" && !split ? PLAN_ACT_LABEL : MODE_LABEL[mode];

  async function save() {
    setStatus({ kind: "saving" });
    try {
      const result = await ideMessenger.request("config/setModeModels", update);
      if (result.status === "success" && result.content.saved) {
        setStatus({ kind: "idle" });
        return;
      }
      setStatus({
        kind: "error",
        message:
          result.status === "success"
            ? "These settings can only be saved to a local YAML config, and the selected config is not one."
            : "Could not save. Check that the config file is not read-only.",
      });
    } catch {
      // A thrown request must not leave the button stuck on "Saving...".
      setStatus({
        kind: "error",
        message: "Could not save. Check that the config file is not read-only.",
      });
    }
  }

  return (
    <Card>
      <div className="mb-3">
        <div className="text-base font-medium">Which model does what</div>
        <p className="mt-1 text-xs text-description">
          Tick the models each mode offers. The star marks the one selected when
          you switch into the mode. Loop items, re-plans and subagents take one
          model each; left blank, they use the Agent model, the Plan model and
          the starting turn's model. Prompt picks the system text of a mode
          (full, short, or a block from prompts), and Reminder the one-line note
          added to your messages. Saved to config.yaml.
        </p>
        <p className="mt-1 text-xs text-description" data-testid="mode-not-set">
          What Not set does. Reasoning effort: {EFFORT_NOT_SET}. Prompt: the
          short text for a Qwen model, the full one for every other. Reminder:
          on for Loop items and for a model on the short or tailored text. Where
          a mode's model is known, the choice names what applies.
        </p>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            data-testid="split-plan-act"
            checked={split}
            disabled={planActDiffer(draft)}
            onChange={(e) => setSplitChosen(e.target.checked)}
          />
          Use different models for Plan and Act
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            data-testid="show-advanced-uses"
            checked={advanced}
            disabled={advancedInUse(draft)}
            onChange={(e) => setAdvancedChosen(e.target.checked)}
          />
          Advanced: Loop items, re-plans and subagents
        </label>
        {planActDiffer(draft) && (
          <span className="text-description" data-testid="split-locked">
            Plan and Agent are set differently. Make them match to turn this
            off.
          </span>
        )}
      </div>

      <table
        className="block w-full overflow-x-auto text-sm"
        data-testid="mode-models-table"
      >
        <thead>
          <tr className="text-left text-xs text-description">
            <th className="py-1 font-normal">Model</th>
            {columns.map((mode) => (
              <th
                key={mode}
                className="px-2 py-1 text-center font-normal"
                title={MODE_FALLBACK_HINT[mode]}
              >
                {columnLabel(mode)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {models.map((model) => (
            <tr key={model.title} className="border-t border-command-border">
              <td className="py-1.5 pr-2">
                <span className="line-clamp-1">{model.title}</span>
              </td>
              {columns.map((mode) => (
                <td key={mode} className="px-2 py-1.5">
                  <ModeCell
                    label={columnLabel(mode)}
                    mode={mode}
                    title={model.title}
                    draft={draft[mode]}
                    onChange={(next) => edit(mode, next)}
                  />
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-command-border">
            <td className="py-1.5 pr-2 text-xs text-description">
              Reasoning effort
            </td>
            {columns.map((mode) => (
              <td key={mode} className="px-2 py-1.5 text-center">
                <select
                  aria-label={`Reasoning effort for ${columnLabel(mode)}`}
                  value={draft[mode].effort ?? ""}
                  disabled={draft[mode].offered.length === 0}
                  onChange={(e) =>
                    edit(
                      mode,
                      setEffort(
                        draft[mode],
                        (e.target.value || undefined) as
                          ModeReasoningEffort | undefined,
                      ),
                    )
                  }
                  className={SELECT_CLASS}
                >
                  {EFFORTS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </td>
            ))}
          </tr>
          <tr className="border-t border-command-border">
            <td className="py-1.5 pr-2 text-xs text-description">Prompt</td>
            {columns.map((mode) => {
              if (!isTurnMode(mode)) return <td key={mode} />;
              const prompt = draft[mode].prompt;
              // A hand-written name that is not a loaded block still shows
              const options = [
                {
                  value: "",
                  label: promptNotSetLabel(
                    mode,
                    draft,
                    config.modelsByRole.chat,
                    promptBlocks,
                  ),
                },
                ...PROMPT_PROFILES,
                ...promptBlocks.map((name) => ({ value: name, label: name })),
              ];
              if (prompt && !options.some((o) => o.value === prompt)) {
                options.push({ value: prompt, label: prompt });
              }
              return (
                <td key={mode} className="px-2 py-1.5 text-center">
                  <select
                    aria-label={`Prompt for ${columnLabel(mode)}`}
                    value={prompt ?? ""}
                    onChange={(e) =>
                      edit(
                        mode,
                        setPrompt(draft[mode], e.target.value || undefined),
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </td>
              );
            })}
          </tr>
          <tr className="border-t border-command-border">
            <td className="py-1.5 pr-2 text-xs text-description">Reminder</td>
            {columns.map((mode) => {
              if (!isTurnMode(mode)) return <td key={mode} />;
              const tail = draft[mode].tail;
              const option = tailOption(tail);
              return (
                <td key={mode} className="px-2 py-1.5 text-center">
                  <select
                    aria-label={`Reminder for ${columnLabel(mode)}`}
                    value={option}
                    onChange={(e) => {
                      const value = e.target.value;
                      // "Text..." starts with an empty line, which counts as
                      // not set until something is typed
                      edit(
                        mode,
                        setTail(
                          draft[mode],
                          value === TAIL_TEXT
                            ? option === TAIL_TEXT
                              ? tail
                              : ""
                            : value || undefined,
                        ),
                      );
                    }}
                    className={SELECT_CLASS}
                  >
                    <option value="">
                      {reminderNotSetLabel(
                        mode,
                        draft,
                        config.modelsByRole.chat,
                        promptBlocks,
                      )}
                    </option>
                    {TAILS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {option === TAIL_TEXT && (
                    <input
                      type="text"
                      aria-label={`Reminder text for ${columnLabel(mode)}`}
                      value={tail ?? ""}
                      placeholder="One line, added to your messages"
                      onChange={(e) =>
                        edit(mode, setTail(draft[mode], e.target.value))
                      }
                      className={`mt-1 w-full ${SELECT_CLASS}`}
                    />
                  )}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>

      <div className="mt-3 flex items-center gap-2">
        <Button
          size="sm"
          disabled={!dirty || status.kind === "saving"}
          onClick={save}
          data-testid="mode-models-save"
        >
          {status.kind === "saving" ? "Saving..." : "Save"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!dirty || status.kind === "saving"}
          onClick={() => {
            setDraft(loaded);
            setStatus({ kind: "idle" });
          }}
        >
          Reset
        </Button>
        {status.kind === "error" && (
          <span className="text-xs text-error" role="alert">
            {status.message}
          </span>
        )}
      </div>
    </Card>
  );
}
