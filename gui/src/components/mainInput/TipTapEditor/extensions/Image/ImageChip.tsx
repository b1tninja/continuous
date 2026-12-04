import { NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { useState } from "react";
import { imageChipCaption } from "./imageChipInfo";

/**
 * An image in the prompt: the picture, a caption with its size and an
 * estimated token cost, and a Remove button that Tab reaches.
 */
export function ImageChip({ node, deleteNode }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const caption = imageChipCaption(src, size);
  const alt = String(node.attrs.alt ?? "") || "Attached image";

  return (
    <NodeViewWrapper
      as="span"
      className="mx-1 inline-flex max-w-full flex-col align-top"
      data-testid="image-chip"
    >
      <img
        src={src}
        alt={alt}
        className="max-h-[210px] max-w-full object-contain"
        onLoad={(e) =>
          setSize({
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          })
        }
      />
      <span className="flex items-center gap-1 text-xs text-description">
        {caption && <span data-testid="image-chip-caption">{caption}</span>}
        <button
          type="button"
          contentEditable={false}
          data-testid="image-chip-remove"
          aria-label={`Remove ${alt}`}
          className="min-h-6 min-w-6 cursor-pointer rounded border-none bg-transparent px-1 text-inherit hover:underline"
          onClick={() => deleteNode()}
        >
          Remove
        </button>
      </span>
    </NodeViewWrapper>
  );
}
