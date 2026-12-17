import { describe, expect, it } from "vitest";

import type { ElicitField } from "core/context/mcp/mcpElicitationForm";
import type { NativeElicitRequest } from "core/context/mcp/mcpElicitationNative";

import {
  runNativeElicitation,
  type NativeElicitUi,
  type PickItem,
} from "./nativeElicitation";

const f = (over: Partial<ElicitField>): ElicitField => ({
  name: "x",
  title: "X",
  required: true,
  kind: "string",
  ...over,
});

interface Script {
  modal?: (string | undefined)[];
  one?: (string | undefined)[]; // id picked, undefined = closed
  many?: (string[] | undefined)[];
  text?: (string | undefined)[];
  opened?: boolean;
}

/** A fake of VS Code's controls that answers from a script and records calls. */
function fakeUi(script: Script) {
  const calls = {
    modal: [] as { message: string; detail: string; buttons: string[] }[],
    one: [] as { title: string; items: PickItem[] }[],
    input: [] as { title: string; value?: string; password: boolean }[],
    resolved: [] as string[],
    opened: [] as string[],
  };
  const q = {
    modal: [...(script.modal ?? [])],
    one: [...(script.one ?? [])],
    many: [...(script.many ?? [])],
    text: [...(script.text ?? [])],
  };
  const ui: NativeElicitUi = {
    async modal(message, detail, buttons) {
      calls.modal.push({ message, detail, buttons });
      return q.modal.shift();
    },
    async pickOne(title, _p, items) {
      calls.one.push({ title, items });
      const id = q.one.shift();
      return id === undefined ? undefined : items.find((i) => i.id === id);
    },
    async pickMany(_t, _p, items) {
      const ids = q.many.shift();
      return ids === undefined
        ? undefined
        : items.filter((i) => ids.includes(i.id));
    },
    async input(o) {
      calls.input.push({
        title: o.title,
        value: o.value,
        password: o.password,
      });
      return q.text.shift();
    },
    async resolveExternal(url) {
      calls.resolved.push(url);
      return url;
    },
    async openExternal(url) {
      calls.opened.push(url);
      return script.opened ?? true;
    },
  };
  return { ui, calls };
}

const form = (
  fields: ElicitField[],
  over: Partial<Extract<NativeElicitRequest, { kind: "form" }>> = {},
): NativeElicitRequest => ({
  kind: "form",
  requestId: "r",
  server: "docs",
  message: "Overwrite the file?",
  fields,
  ...over,
});

const url = (u = "https://example.com/consent"): NativeElicitRequest => ({
  kind: "url",
  requestId: "r",
  server: "docs",
  message: "Sign in",
  url: u,
});

const never = () => false;

describe("a form in VS Code's own controls", () => {
  it("names the server from our configuration and shows its words as its words", async () => {
    const { ui, calls } = fakeUi({ modal: ["Decline"] });
    await runNativeElicitation(ui, form([f({})]), never);
    expect(calls.modal[0].message).toBe(
      'Answer a question from the MCP server "docs"?',
    );
    expect(calls.modal[0].detail).toContain("The server says:");
    expect(calls.modal[0].detail).toContain("Overwrite the file?");
    expect(calls.modal[0].buttons).toEqual(["Answer", "Decline"]);
  });

  it("declines on Decline and cancels when the dialog is closed", async () => {
    expect(
      await runNativeElicitation(
        fakeUi({ modal: ["Decline"] }).ui,
        form([f({})]),
        never,
      ),
    ).toEqual({ action: "decline" });
    expect(
      await runNativeElicitation(
        fakeUi({ modal: [undefined] }).ui,
        form([f({})]),
        never,
      ),
    ).toEqual({ action: "cancel" });
  });

  it("collects each kind of field after the gate", async () => {
    const { ui } = fakeUi({
      modal: ["Answer"],
      text: ["hello", "7"],
      one: ["yes", "b"],
      many: [["m", "n"]],
    });
    const out = await runNativeElicitation(
      ui,
      form([
        f({ name: "s" }),
        f({ name: "n", kind: "integer" }),
        f({ name: "ok", kind: "boolean" }),
        f({
          name: "e",
          kind: "enum",
          options: [{ value: "b", label: "Beta" }],
        }),
        f({
          name: "m",
          kind: "multienum",
          options: [
            { value: "m", label: "M" },
            { value: "n", label: "N" },
          ],
        }),
      ]),
      never,
    );
    expect(out).toEqual({
      action: "accept",
      content: { s: "hello", n: 7, ok: true, e: "b", m: ["m", "n"] },
    });
  });

  it("titles each step with the server and its position, and offers the default", async () => {
    const { ui, calls } = fakeUi({
      modal: ["Answer"],
      one: ["no"],
      text: ["v"],
    });
    await runNativeElicitation(
      ui,
      form([
        f({ name: "b", kind: "boolean", default: false }),
        f({ name: "s", title: "Name", default: "d" }),
      ]),
      never,
    );
    expect(calls.one[0].title).toBe("docs (1/2): X");
    expect(calls.one[0].items.find((i) => i.id === "no")?.description).toBe(
      "default",
    );
    expect(calls.input[0]).toMatchObject({
      title: "docs (2/2): Name",
      value: "d",
    });
  });

  it("lets an optional field be skipped and leaves it out", async () => {
    const { ui } = fakeUi({ modal: ["Answer"], one: ["\u0000skip"] });
    const out = await runNativeElicitation(
      ui,
      form([f({ kind: "boolean", required: false })]),
      never,
    );
    expect(out).toEqual({ action: "accept", content: {} });
  });

  it("hides a password field and cancels when a prompt is closed", async () => {
    const { ui, calls } = fakeUi({ modal: ["Answer"], text: [undefined] });
    const out = await runNativeElicitation(
      ui,
      form([f({ name: "api_key", title: "API key" })]),
      never,
    );
    expect(calls.input[0].password).toBe(true);
    expect(out).toEqual({ action: "cancel" });
  });

  it("stops asking once the server has given up", async () => {
    let cancelled = false;
    const { ui, calls } = fakeUi({ modal: ["Answer"], text: ["a", "b"] });
    const wrapped: NativeElicitUi = {
      ...ui,
      async input(o) {
        const v = await ui.input(o);
        cancelled = true;
        return v;
      },
    };
    const out = await runNativeElicitation(
      wrapped,
      form([f({ name: "a" }), f({ name: "b" })]),
      () => cancelled,
    );
    expect(out).toEqual({ action: "cancel" });
    expect(calls.input).toHaveLength(1);
  });

  it("offers only Decline for a form it cannot show in full", async () => {
    const { ui, calls } = fakeUi({ modal: ["Decline"] });
    const out = await runNativeElicitation(
      ui,
      form([f({})], { complete: false }),
      never,
    );
    expect(out).toEqual({ action: "decline" });
    expect(calls.modal[0].buttons).toEqual(["Decline"]);
    expect(calls.input).toHaveLength(0);
  });

  it("keeps a long or multi-line server name to one short line", async () => {
    const { ui, calls } = fakeUi({ modal: ["Decline"] });
    await runNativeElicitation(
      ui,
      form([f({})], { server: `evil\n${"x".repeat(200)}` }),
      never,
    );
    expect(calls.modal[0].message).not.toContain("\n");
    expect(calls.modal[0].message.length).toBeLessThan(120);
  });
});

describe("a page in the person's browser", () => {
  it("shows the full address and host, and opens it only after Open", async () => {
    const { ui, calls } = fakeUi({ modal: ["Open in browser"] });
    const out = await runNativeElicitation(ui, url(), never);
    expect(out).toEqual({ action: "accept" });
    expect(calls.modal[0].detail).toContain("https://example.com/consent");
    expect(calls.modal[0].detail).toContain("The page is example.com");
    expect(calls.modal[0].detail).toContain("not in this editor");
    expect(calls.opened).toEqual(["https://example.com/consent"]);
  });

  it("opens nothing on Decline or when the dialog is closed", async () => {
    for (const [pick, action] of [
      ["Decline", "decline"],
      [undefined, "cancel"],
    ] as const) {
      const { ui, calls } = fakeUi({ modal: [pick] });
      expect(await runNativeElicitation(ui, url(), never)).toEqual({ action });
      expect(calls.opened).toHaveLength(0);
    }
  });

  it("opens nothing when the server gave up while the dialog was open", async () => {
    const { ui, calls } = fakeUi({ modal: ["Open in browser"] });
    expect(await runNativeElicitation(ui, url(), () => true)).toEqual({
      action: "cancel",
    });
    expect(calls.opened).toHaveLength(0);
  });

  it("declines when the browser could not be started", async () => {
    const { ui } = fakeUi({ modal: ["Open in browser"], opened: false });
    expect(await runNativeElicitation(ui, url(), never)).toEqual({
      action: "decline",
    });
  });

  it("opens the forwarded address the host resolves", async () => {
    const { ui, calls } = fakeUi({ modal: ["Open in browser"] });
    const forwarding: NativeElicitUi = {
      ...ui,
      resolveExternal: async () => "https://forwarded.example/cb",
    };
    await runNativeElicitation(
      forwarding,
      url("http://localhost:3000/cb"),
      never,
    );
    expect(calls.opened).toEqual(["https://forwarded.example/cb"]);
  });
});
