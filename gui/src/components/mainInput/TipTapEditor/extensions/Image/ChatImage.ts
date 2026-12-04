import Image from "@tiptap/extension-image";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ImageChip } from "./ImageChip";

/** The editor's image node, drawn as a chip with a caption and Remove. */
export const ChatImage = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ImageChip);
  },
});
