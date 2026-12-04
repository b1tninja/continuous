import { dataUrlByteLength } from "../../utils/imageUtils";

/** Pixels per side of one image tile in the token estimate. */
const TILE_PIXELS = 28;

/**
 * About how many tokens an image costs a Claude model:
 * ceil(width / 28) * ceil(height / 28). Other providers count differently, so
 * the chip says "about" and the number is an estimate, never a limit.
 */
export function estimateImageTokens(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.ceil(width / TILE_PIXELS) * Math.ceil(height / TILE_PIXELS);
}

/** "812 B", "48 KB" or "1.3 MB". */
export function formatImageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The caption of an image chip: dimensions (once the image has loaded), the
 * encoded size and the estimated token count. Empty parts are left out.
 */
export function imageChipCaption(
  src: string,
  size: { width: number; height: number } | null,
): string {
  const parts: string[] = [];
  if (size && size.width > 0 && size.height > 0) {
    parts.push(`${size.width} x ${size.height}`);
  }
  const bytes = src.startsWith("data:") ? dataUrlByteLength(src) : 0;
  if (bytes > 0) parts.push(formatImageBytes(bytes));
  if (size) {
    const tokens = estimateImageTokens(size.width, size.height);
    if (tokens > 0)
      parts.push(`about ${tokens.toLocaleString("en-US")} tokens`);
  }
  return parts.join(", ");
}
