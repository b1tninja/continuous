import { render } from "ink-testing-library";
import React from "react";
import { describe, expect, it } from "vitest";

import { summaryItem } from "../../compaction.js";

import { MemoizedMessage } from "./MemoizedMessage.js";

describe("a compaction summary in the TUI", () => {
  it("is a divider, not the summary text as a message of the person's", () => {
    // A compaction keeps the conversation on screen; its summary is a user
    // message for the model only
    const { lastFrame } = render(
      <MemoizedMessage item={summaryItem("SUMMARY-TEXT")} index={3} />,
    );
    const frame = lastFrame() ?? "";
    expect(frame).not.toContain("SUMMARY-TEXT");
    expect(frame).not.toContain("Previous conversation summary");
    expect(frame).toContain("─");
  });
});
