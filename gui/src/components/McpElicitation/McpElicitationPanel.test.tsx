import { act, fireEvent, screen, within } from "@testing-library/react";
import type { ElicitField } from "core/context/mcp/mcpElicitationForm";
import type { McpElicitRequest } from "core/context/mcp/mcpElicitationIde";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { mcpElicitationQueue } from "../../util/mcpElicitationQueue";
import { renderWithProviders } from "../../util/test/render";
import { McpElicitationPanel } from "./McpElicitationPanel";

const FIELDS: ElicitField[] = [
  {
    name: "team",
    title: "Team",
    description: "Who owns the document",
    required: true,
    kind: "string",
    default: "core",
    minLength: 2,
  },
  {
    name: "retries",
    title: "Retries",
    required: false,
    kind: "integer",
    minimum: 1,
    maximum: 5,
  },
  {
    name: "confirm",
    title: "Confirm",
    required: false,
    kind: "boolean",
    default: true,
  },
  {
    name: "region",
    title: "Region",
    required: true,
    kind: "enum",
    options: [
      { value: "eu", label: "Europe" },
      { value: "us", label: "United States" },
    ],
    default: "us",
  },
  {
    name: "labels",
    title: "Labels",
    required: false,
    kind: "multienum",
    options: [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ],
    default: ["b"],
  },
];

const request = (over: Partial<McpElicitRequest> = {}): McpElicitRequest => ({
  requestId: "r1",
  server: "docs",
  message: "Confirm the write",
  fields: FIELDS,
  ...over,
});

let messenger: MockIdeMessenger;
let post: ReturnType<typeof vi.spyOn>;

async function setup() {
  messenger = new MockIdeMessenger();
  post = vi.spyOn(messenger, "post");
  const rendered = await renderWithProviders(<McpElicitationPanel />, {
    mockIdeMessenger: messenger,
  });
  return rendered;
}

async function show(req: McpElicitRequest) {
  await act(async () => {
    messenger.mockMessageToWebview("mcp/elicit", req);
  });
}

const answers = () =>
  post.mock.calls.filter((c: any[]) => c[0] === "mcp/elicit/answer");

beforeEach(() => mcpElicitationQueue.clear());
afterEach(() => mcpElicitationQueue.clear());

describe("McpElicitationPanel", () => {
  it("renders nothing without a request", async () => {
    await setup();
    expect(screen.queryByTestId("mcp-elicitation")).toBeNull();
  });

  it("names the server, shows its message and tells core the form is on screen", async () => {
    await setup();
    await show(request());
    expect(screen.getByText("docs asks you")).toBeTruthy();
    expect(screen.getByTestId("mcp-elicitation-message").textContent).toBe(
      "Confirm the write",
    );
    expect(post).toHaveBeenCalledWith("mcp/elicit/ack", { requestId: "r1" });
  });

  it("shows every field kind with its real default, and says unspecified when there is none", async () => {
    await setup();
    await show(request());
    expect((screen.getByLabelText(/Team/) as HTMLInputElement).value).toBe(
      "core",
    );
    expect((screen.getByLabelText(/Retries/) as HTMLInputElement).value).toBe(
      "",
    );
    expect((screen.getByLabelText(/Confirm/) as HTMLSelectElement).value).toBe(
      "true",
    );
    expect((screen.getByLabelText(/Region/) as HTMLSelectElement).value).toBe(
      "us",
    );
    const beta = screen.getByLabelText("Beta") as HTMLInputElement;
    expect(beta.checked).toBe(true);
    expect((screen.getByLabelText("Alpha") as HTMLInputElement).checked).toBe(
      false,
    );
    const retries = screen.getByTestId("mcp-elicitation-field-retries");
    expect(retries.textContent).toContain("Default: unspecified.");
    expect(retries.textContent).toContain("A whole number, 1 to 5.");
    expect(
      screen.getByTestId("mcp-elicitation-field-region").textContent,
    ).toContain("Default: United States.");
    expect(
      screen.getByTestId("mcp-elicitation-field-labels").textContent,
    ).toContain("Default: Beta.");
  });

  it("marks required fields and leaves optional ones marked optional", async () => {
    await setup();
    await show(request());
    const team = screen.getByTestId("mcp-elicitation-field-team");
    expect(within(team).getByTestId("mcp-elicitation-required")).toBeTruthy();
    const retries = screen.getByTestId("mcp-elicitation-field-retries");
    expect(
      within(retries).queryByTestId("mcp-elicitation-required"),
    ).toBeNull();
    expect(retries.textContent).toContain("(optional)");
    expect(
      (screen.getByLabelText(/Team/) as HTMLElement).getAttribute(
        "aria-required",
      ),
    ).toBe("true");
  });

  it("focuses the first field", async () => {
    await setup();
    await show(request());
    expect(document.activeElement).toBe(screen.getByLabelText(/Team/));
  });

  it("submits the typed values with the right types", async () => {
    const { user } = await setup();
    await show(request());
    await user.clear(screen.getByLabelText(/Team/));
    await user.type(screen.getByLabelText(/Team/), "platform");
    await user.type(screen.getByLabelText(/Retries/), "3");
    await user.selectOptions(screen.getByLabelText(/Confirm/), "false");
    await user.selectOptions(screen.getByLabelText(/Region/), "eu");
    await user.click(screen.getByLabelText("Alpha"));
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    expect(answers()).toEqual([
      [
        "mcp/elicit/answer",
        {
          requestId: "r1",
          response: {
            action: "accept",
            content: {
              team: "platform",
              retries: 3,
              confirm: false,
              region: "eu",
              labels: ["b", "a"],
            },
          },
        },
      ],
    ]);
    expect(screen.queryByTestId("mcp-elicitation")).toBeNull();
  });

  it("leaves an optional field out when it is empty", async () => {
    const { user } = await setup();
    await show(request());
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    const [, payload] = answers()[0] as [string, any];
    expect(payload.response.content).toEqual({
      team: "core",
      confirm: true,
      region: "us",
      labels: ["b"],
    });
  });

  it("shows errors before submitting and sends nothing while the form is wrong", async () => {
    const { user } = await setup();
    await show(request());
    await user.clear(screen.getByLabelText(/Team/));
    await user.type(screen.getByLabelText(/Retries/), "9");
    await user.selectOptions(screen.getByLabelText(/Region/), "");
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toContain('"Team" is required');
    expect(alerts).toContain('"Retries" is at most 5');
    expect(alerts).toContain('"Region" is required');
    expect(screen.getByLabelText(/Team/).getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(screen.getByLabelText(/Team/));
    expect(answers()).toHaveLength(0);
    // fixing it clears the error and submits
    await user.type(screen.getByLabelText(/Team/), "ab");
    await user.clear(screen.getByLabelText(/Retries/));
    await user.selectOptions(screen.getByLabelText(/Region/), "eu");
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    expect(answers()).toHaveLength(1);
  });

  it("checks a number against its type, minimum and length", async () => {
    const { user } = await setup();
    await show(request());
    await user.type(screen.getByLabelText(/Retries/), "2.5");
    await user.tab();
    expect(screen.getByRole("alert").textContent).toBe(
      '"Retries" is a whole number',
    );
    await user.clear(screen.getByLabelText(/Team/));
    await user.type(screen.getByLabelText(/Team/), "x");
    await user.tab();
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain(
      '"Team" is at least 2 characters',
    );
  });

  it("requires a choice of a required multi-select", async () => {
    const { user } = await setup();
    await show(
      request({
        fields: [
          {
            name: "labels",
            title: "Labels",
            required: true,
            kind: "multienum",
            options: [{ value: "a", label: "Alpha" }],
          },
        ],
      }),
    );
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    expect(screen.getByRole("alert").textContent).toBe('"Labels" is required');
    await user.click(screen.getByLabelText("Alpha"));
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    expect((answers()[0] as any)[1].response.content).toEqual({
      labels: ["a"],
    });
  });

  it("declines", async () => {
    const { user } = await setup();
    await show(request());
    await user.click(screen.getByTestId("mcp-elicitation-decline"));
    expect(answers()).toEqual([
      [
        "mcp/elicit/answer",
        { requestId: "r1", response: { action: "decline" } },
      ],
    ]);
  });

  it("cancels on the dismiss button and on Escape", async () => {
    const { user } = await setup();
    await show(request());
    await user.click(screen.getByTestId("mcp-elicitation-dismiss"));
    expect((answers()[0] as any)[1].response).toEqual({ action: "cancel" });

    await show(request({ requestId: "r2" }));
    fireEvent.keyDown(screen.getByLabelText(/Team/), { key: "Escape" });
    expect((answers()[1] as any)[1]).toEqual({
      requestId: "r2",
      response: { action: "cancel" },
    });
  });

  it("submits with Enter in a text field", async () => {
    const { user } = await setup();
    await show(request({ fields: [FIELDS[0]] }));
    await user.type(screen.getByLabelText(/Team/), "{Enter}");
    expect((answers()[0] as any)[1].response).toEqual({
      action: "accept",
      content: { team: "core" },
    });
  });

  it("never pre-fills or shows the default of a secret and masks what is typed", async () => {
    const { user } = await setup();
    await show(
      request({
        fields: [
          {
            name: "apiToken",
            title: "API token",
            required: true,
            kind: "string",
            default: "hunter2",
          },
        ],
      }),
    );
    const input = screen.getByLabelText(/API token/) as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.value).toBe("");
    expect(screen.getByTestId("mcp-elicitation").textContent).not.toContain(
      "hunter2",
    );
    await user.click(screen.getByTestId("mcp-elicitation-submit"));
    expect(answers()).toHaveLength(0);
  });

  it("queues a second form behind the first instead of overwriting it", async () => {
    const { user } = await setup();
    await show(request({ requestId: "r1", server: "docs" }));
    await show(request({ requestId: "r2", server: "billing" }));
    expect(screen.getByText("docs asks you")).toBeTruthy();
    expect(screen.queryByText("billing asks you")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-waiting").textContent).toBe(
      "1 more waiting",
    );
    // both were shown to core, so the second is not cancelled for want of an ack
    const acks = post.mock.calls
      .filter((c: any[]) => c[0] === "mcp/elicit/ack")
      .map((c: any[]) => c[1].requestId);
    expect(acks).toEqual(["r1", "r2"]);
    await user.click(screen.getByTestId("mcp-elicitation-decline"));
    expect(screen.getByText("billing asks you")).toBeTruthy();
    expect(screen.queryByTestId("mcp-elicitation-waiting")).toBeNull();
    // the next form starts from its own defaults, not the first one's input
    expect((screen.getByLabelText(/Team/) as HTMLInputElement).value).toBe(
      "core",
    );
  });

  it("takes a withdrawn form down without answering it", async () => {
    await setup();
    await show(request({ requestId: "r1" }));
    await show(request({ requestId: "r2", server: "billing" }));
    await act(async () => {
      messenger.mockMessageToWebview("mcp/elicit/withdraw", {
        requestId: "r1",
      });
    });
    expect(screen.getByText("billing asks you")).toBeTruthy();
    await act(async () => {
      messenger.mockMessageToWebview("mcp/elicit/withdraw", {
        requestId: "r2",
      });
    });
    expect(screen.queryByTestId("mcp-elicitation")).toBeNull();
    expect(answers()).toHaveLength(0);
  });

  it("ignores a repeated request with the same id", async () => {
    await setup();
    await show(request());
    await show(request());
    expect(screen.queryByTestId("mcp-elicitation-waiting")).toBeNull();
  });

  it("a schema with no fields is a confirmation: the message, Accept and Decline", async () => {
    await setup();
    await show(request({ fields: [] }));
    expect(screen.queryByTestId("mcp-elicitation-submit")?.textContent).toBe(
      "Accept",
    );
    expect(screen.queryByTestId("mcp-elicitation-incomplete")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-submit"));
    });
    expect(answers()[0][1]).toEqual({
      requestId: "r1",
      response: { action: "accept", content: {} },
    });
  });

  it("a form with a field it cannot show offers Decline only and says why", async () => {
    await setup();
    await show(request({ fields: [], complete: false }));
    expect(screen.getByTestId("mcp-elicitation-incomplete")).toBeTruthy();
    expect(screen.queryByTestId("mcp-elicitation-submit")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-decline"));
    });
    expect(answers()[0][1].response).toEqual({ action: "decline" });
  });

  it("renders the server's message as Markdown, never as raw HTML", async () => {
    await setup();
    await show(
      request({
        message: "**Quarterly plan**\n\n<img src=x onerror=alert(1)>",
      }),
    );
    const message = screen.getByTestId("mcp-elicitation-message");
    expect(message.querySelector("strong")?.textContent).toBe("Quarterly plan");
    expect(message.querySelector("img")).toBeNull();
  });
});
