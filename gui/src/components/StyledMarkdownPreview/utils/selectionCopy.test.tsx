import { fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { setupStore } from "../../../redux/store";
import { takeSelectionCopy } from "../../../util/selectionCopyHtml";
import StyledMarkdownPreview from "../index";

const SOURCE = [
  "## Plan",
  "",
  "Some **bold** text and a [link](https://example.com) and a [bad](javascript:alert(1)) one.",
  "",
  "- first",
  "- second",
  "",
  "| A | B |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  "```ts",
  "const x = 1;",
  "```",
].join("\n");

function copyWith(select: (container: HTMLElement) => Range) {
  const { container } = render(
    <Provider store={setupStore({})}>
      <StyledMarkdownPreview source={SOURCE} />
    </Provider>,
  );
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(select(container));
  const setData = vi.fn();
  const event = fireEvent.copy(container.firstElementChild!, {
    clipboardData: { setData },
  });
  const data = (type: string) =>
    setData.mock.calls.find((c) => c[0] === type)?.[1] as string | undefined;
  return { data, setData, prevented: !event };
}

describe("copying a selection of a rendered message", () => {
  it("writes allow-listed html with inline styles beside the text", () => {
    const { data, prevented } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container.firstElementChild!);
      return range;
    });
    expect(prevented).toBe(true);
    const html = data("text/html")!;
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("h2")?.textContent).toBe("Plan");
    expect(doc.querySelector("strong")?.textContent).toBe("bold");
    expect(doc.querySelectorAll("ul li")).toHaveLength(2);
    expect(doc.querySelectorAll("table td")).toHaveLength(2);
    expect(doc.querySelector("pre code")?.textContent).toContain(
      "const x = 1;",
    );
    const links = [...doc.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toEqual(["https://example.com"]);
    expect(html).not.toMatch(/class=|<button|<svg|<script|\son\w+=/i);
    for (const element of doc.body.querySelectorAll("*")) {
      for (const attr of element.attributes) {
        expect(["style", "href"]).toContain(attr.name);
      }
    }
    expect(data("text/plain")).toContain("Plan");
    expect(takeSelectionCopy()?.html).toBe(html);
  });

  it("copies only the code, as text, inside a code block", () => {
    const { data, setData } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container.querySelector("pre code")!);
      return range;
    });
    expect(data("text/plain")).toContain("const x = 1;");
    expect(setData.mock.calls.some((c) => c[0] === "text/html")).toBe(false);
  });
});
