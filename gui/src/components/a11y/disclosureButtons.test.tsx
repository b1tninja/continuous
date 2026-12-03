import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CollapsibleContainer } from "../StyledMarkdownPreview/StepContainerPreToolbar/CollapsibleContainer";
import { FileInfo } from "../StyledMarkdownPreview/StepContainerPreToolbar/FileInfo";
import { ToolbarButtonWithTooltip } from "../StyledMarkdownPreview/StepContainerPreToolbar/ToolbarButtonWithTooltip";
import ToggleDiv from "../ToggleDiv";

describe("disclosures and code-block controls are buttons", () => {
  it("ToggleDiv opens with Tab and Enter and says whether it is open", async () => {
    const user = userEvent.setup();
    render(
      <ToggleDiv title="Rules" testId="rules-toggle">
        body
      </ToggleDiv>,
    );
    const toggle = screen.getByRole("button", { name: "Rules" });
    expect(toggle.getAttribute("data-testid")).toBe("rules-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.tab();
    expect(document.activeElement).toBe(toggle);
    await user.keyboard("{Enter}");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard(" ");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("the toolbar button has a name and works from the keyboard", async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(
      <ToolbarButtonWithTooltip onClick={onClick} tooltipContent="Apply">
        <span aria-hidden>icon</span>
      </ToolbarButtonWithTooltip>,
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Apply" }),
    );
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("a long code block expands and collapses by keyboard", async () => {
    const user = userEvent.setup();
    render(
      <CollapsibleContainer collapsible>
        <pre>code</pre>
      </CollapsibleContainer>,
    );
    await user.tab();
    await user.keyboard("{Enter}");
    const collapse = screen.getByRole("button", {
      name: "Collapse to compact view",
    });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
  });

  it("a file name is a button only when it opens the file", () => {
    const { rerender } = render(<FileInfo filepath="/a/b/c.ts" />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<FileInfo filepath="/a/b/c.ts" onClick={() => {}} />);
    expect(screen.getByRole("button").textContent).toContain("c.ts");
  });
});
