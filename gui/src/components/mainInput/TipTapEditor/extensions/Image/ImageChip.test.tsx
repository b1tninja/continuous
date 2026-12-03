import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Editor, EditorContent, useEditor } from "@tiptap/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ChatImage } from "./ChatImage";

const SRC = "data:image/png;base64,AAAAAAAA";

let editorRef: Editor | null = null;

function Harness() {
  const editor = useEditor({
    extensions: [
      Document,
      Paragraph,
      Text,
      ChatImage.configure({ inline: true }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: SRC } }],
        },
      ],
    },
  });
  editorRef = editor;
  return <EditorContent editor={editor} />;
}

describe("image chip", () => {
  it("shows size and an estimate after the image loads, and Remove deletes it", async () => {
    render(<Harness />);
    const chip = await screen.findByTestId("image-chip");
    const img = chip.querySelector("img")!;
    Object.defineProperty(img, "naturalWidth", { value: 56 });
    Object.defineProperty(img, "naturalHeight", { value: 28 });
    fireEvent.load(img);
    await waitFor(() =>
      expect(screen.getByTestId("image-chip-caption").textContent).toBe(
        "56 x 28, 6 B, about 2 tokens",
      ),
    );

    const remove = screen.getByRole("button", {
      name: "Remove Attached image",
    });
    remove.focus();
    expect(document.activeElement).toBe(remove);
    await userEvent.setup().click(remove);
    await waitFor(() => expect(screen.queryByTestId("image-chip")).toBeNull());
    expect(JSON.stringify(editorRef?.getJSON())).not.toContain('image"');
  });
});
