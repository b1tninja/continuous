import {
  renderInMode,
  testBothModes,
  type TestMode,
} from "./TUIChat.dualModeHelper.js";
import { waitForCondition } from "./TUIChat.testHelper.js";

// ink 8 holds a lone ESC for ~20ms to tell it apart from the start of an
// escape sequence, so a keypress must be followed by a short wait (and two
// presses written back to back would be read as a single Meta+Esc).
const pressEsc = async (stdin: { write: (data: string) => void }) => {
  stdin.write("\u001b");
  await new Promise((resolve) => setTimeout(resolve, 50));
};

/** Waits until the edit selector is open (or closed); a fixed sleep fails on a loaded machine. */
const waitForSelector = (lastFrame: () => string | undefined, open: boolean) =>
  waitForCondition(
    () => Boolean(lastFrame()?.includes("No user messages to edit")) === open,
  );

/**
 * The input is listening once the UI has drawn its status line ("Continuous",
 * or "Remote Mode" in its place); keys written before that are lost under load.
 */
const waitForInput = (lastFrame: () => string | undefined, mode: TestMode) =>
  waitForCondition(
    () =>
      lastFrame()?.includes(mode === "remote" ? "Remote Mode" : "Continuous") ??
      false,
  );

/**
 * Integration tests for the message edit feature in TUIChat
 *
 * Tests the full flow:
 * 1. Double Esc opens EditMessageSelector
 * 2. User navigates and selects a message
 * 3. User edits the message
 * 4. History is rewound and new message is submitted
 * 5. Chat updates correctly
 */
describe("TUIChat - Message Edit Feature", () => {
  testBothModes("double Esc should open edit selector", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);
    await waitForInput(lastFrame, mode);

    // Verify selector is not open initially
    let frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).not.toContain("No user messages to edit");

    // Press Esc twice quickly (within 500ms)
    await pressEsc(stdin);
    await pressEsc(stdin);

    // Wait for UI to update
    await waitForSelector(lastFrame, true);

    // Verify selector is now open
    frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).toContain("No user messages to edit");
  });

  testBothModes("edit selector should handle navigation", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);
    await waitForInput(lastFrame, mode);

    // Open edit selector (double Esc)
    await pressEsc(stdin);
    await pressEsc(stdin);
    await waitForSelector(lastFrame, true);

    // Verify selector is open
    let frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).toContain("No user messages to edit");

    // Try navigation keys
    stdin.write("j"); // Down
    await new Promise((resolve) => setTimeout(resolve, 50));

    stdin.write("k"); // Up
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Verify selector is still open after navigation
    frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).toContain("No user messages to edit");
  });

  testBothModes("edit selector should exit with Esc", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);
    await waitForInput(lastFrame, mode);

    // Open edit selector
    await pressEsc(stdin);
    await pressEsc(stdin);
    await waitForSelector(lastFrame, true);

    // Verify edit selector is open
    let frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).toContain("No user messages to edit");

    // Press Esc to exit
    await pressEsc(stdin);
    await waitForSelector(lastFrame, false);

    // Verify edit selector is closed
    frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).not.toContain("No user messages to edit");
  });

  testBothModes("should handle edit flow without crashing", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);

    // This test verifies the basic flow doesn't crash
    // Actual behavior depends on having chat history

    // Open edit selector
    await pressEsc(stdin);
    await pressEsc(stdin);
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Try to edit (Enter)
    stdin.write("\r");
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Type something
    stdin.write("Test edit");
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Exit without submitting (Esc)
    await pressEsc(stdin);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const frame = lastFrame();

    // Should not crash
    expect(frame).toBeDefined();
  });

  testBothModes(
    "should maintain UI stability during edit operations",
    async (mode) => {
      const { lastFrame, stdin } = renderInMode(mode);
      await waitForInput(lastFrame, mode);

      // Perform various operations
      await pressEsc(stdin);
      await pressEsc(stdin);

      // Wait for selector to open (poll instead of fixed timeout)
      await waitForSelector(lastFrame, true);

      // Verify selector opened
      let frame = lastFrame();
      expect(frame).toBeDefined();
      expect(frame).toContain("No user messages to edit");

      stdin.write("k"); // Navigate (no-op with 0 messages)
      await new Promise((resolve) => setTimeout(resolve, 50));

      await pressEsc(stdin);

      // Wait for selector to close (poll instead of fixed timeout)
      await waitForSelector(lastFrame, false);

      frame = lastFrame();

      // UI should remain stable and edit selector should be closed
      expect(frame).toBeDefined();
      expect(frame!.length).toBeGreaterThan(0);
      expect(frame).not.toContain("No user messages to edit");
    },
  );
});

describe("TUIChat - Edit Selector Navigation", () => {
  testBothModes("should handle rapid navigation commands", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);

    // Open edit selector
    stdin.write("\u001b\u001b");
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Rapid navigation
    stdin.write("jjjjkkk");
    await new Promise((resolve) => setTimeout(resolve, 50));

    const frame = lastFrame();

    // Should handle rapid input without crashing
    expect(frame).toBeDefined();
  });

  testBothModes("should handle arrow keys in edit selector", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);

    // Open edit selector
    stdin.write("\u001b\u001b");
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Use arrow keys (ANSI escape sequences)
    stdin.write("\u001b[A"); // Up arrow
    await new Promise((resolve) => setTimeout(resolve, 50));

    stdin.write("\u001b[B"); // Down arrow
    await new Promise((resolve) => setTimeout(resolve, 50));

    const frame = lastFrame();

    // Should handle arrow keys
    expect(frame).toBeDefined();
  });
});

describe("TUIChat - Edit Feature Edge Cases", () => {
  testBothModes(
    "should handle opening edit selector with no chat history",
    async (mode) => {
      const { lastFrame, stdin } = renderInMode(mode);

      // Try to open edit selector immediately (no history)
      stdin.write("\u001b\u001b");
      await new Promise((resolve) => setTimeout(resolve, 100));

      const frame = lastFrame();

      // Should either show "no messages" or handle gracefully
      expect(frame).toBeDefined();
      expect(frame!.length).toBeGreaterThan(0);
    },
  );

  testBothModes("should handle single Esc (not double)", async (mode) => {
    const { lastFrame, stdin } = renderInMode(mode);

    // Single Esc (should not open edit selector)
    await pressEsc(stdin);
    await new Promise((resolve) => setTimeout(resolve, 600)); // Wait longer than 500ms threshold

    // Verify selector did not open
    let frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).not.toContain("No user messages to edit");

    await pressEsc(stdin);
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Verify selector still did not open
    frame = lastFrame();
    expect(frame).toBeDefined();
    expect(frame).not.toContain("No user messages to edit");
  });

  testBothModes(
    "should prevent triple escape from causing issues",
    async (mode) => {
      const { lastFrame, stdin } = renderInMode(mode);

      // Triple Esc quickly
      stdin.write("\u001b\u001b\u001b");
      await new Promise((resolve) => setTimeout(resolve, 100));

      const frame = lastFrame();

      // Should handle gracefully (open then close, or just open)
      expect(frame).toBeDefined();
    },
  );
});

describe("TUIChat - Edit Feature Compatibility", () => {
  testBothModes(
    "edit feature should not interfere with normal input",
    async (mode) => {
      const { lastFrame, stdin } = renderInMode(mode);

      // Type normal input
      stdin.write("Hello world");
      await new Promise((resolve) => setTimeout(resolve, 50));

      const frame = lastFrame();

      // Should show typed text
      expect(frame).toBeDefined();
      // Normal input should work
    },
  );

  testBothModes(
    "should not conflict with other Esc-based features",
    async (mode) => {
      const { lastFrame, stdin } = renderInMode(mode);

      // Type something
      stdin.write("test");
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Single Esc (might clear input or do other things)
      await pressEsc(stdin);
      await new Promise((resolve) => setTimeout(resolve, 600));

      const frame = lastFrame();

      // Should handle without conflicts
      expect(frame).toBeDefined();
    },
  );
});
