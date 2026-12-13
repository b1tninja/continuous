import { fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { setupStore } from "../../../redux/store";
import StyledMarkdownPreview from "../index";

function copyWith(select: (container: HTMLElement) => Range) {
  const { container } = render(
    <Provider store={setupStore({})}>
      <StyledMarkdownPreview
        source={"Then $x^2$ is big.\n\n$$a+b$$\n\nDone."}
      />
    </Provider>,
  );
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(select(container));
  const setData = vi.fn();
  const event = fireEvent.copy(container.firstElementChild!, {
    clipboardData: { setData },
  });
  return { setData, prevented: !event };
}

describe("copying a rendered formula", () => {
  it("puts the source of the formulas in a selection on the clipboard", () => {
    const { setData, prevented } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container);
      return range;
    });
    expect(prevented).toBe(true);
    const text = setData.mock.calls.find((c) => c[0] === "text/plain")?.[1];
    expect(text).toContain("Then $x^2$ is big.");
    expect(text).toContain("$$\na+b\n$$");
    expect(text).toContain("Done.");
  });

  it("copies the whole formula when only part of it is selected", () => {
    const { setData } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container.querySelector(".katex-html")!);
      return range;
    });
    expect(setData).toHaveBeenCalledWith("text/plain", "$x^2$");
  });

  it("copies a selection that touches no formula as its text, with formatting", () => {
    const { setData, prevented } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container.querySelector("p:last-of-type")!);
      return range;
    });
    expect(prevented).toBe(true);
    expect(setData).toHaveBeenCalledWith("text/plain", "Done.");
    expect(setData).toHaveBeenCalledWith("text/html", "Done.");
  });

  it("writes the formula source, not KaTeX markup, into the html", () => {
    const { setData } = copyWith((container) => {
      const range = document.createRange();
      range.selectNodeContents(container);
      return range;
    });
    const html = setData.mock.calls.find((c) => c[0] === "text/html")?.[1];
    expect(html).toContain("Then $x^2$ is big.");
    expect(html).not.toContain("katex");
    expect(html).not.toContain("<math");
  });
});
