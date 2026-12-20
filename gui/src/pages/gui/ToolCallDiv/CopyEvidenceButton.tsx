import { useState } from "react";

/**
 * "Copy details" for a call from a malformed reply: the evidence record
 * (core/tools/toolCallEvidence.ts) as text, shapes and lengths only, to send
 * with a report.
 */
export function CopyEvidenceButton({ evidence }: { evidence: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid="tool-call-evidence-copy"
      className="min-h-6 cursor-pointer border-none bg-transparent px-4 text-xs text-link underline hover:brightness-125"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(evidence)
          .then(() => setCopied(true))
          .catch(() => {});
      }}
    >
      {copied ? "Details copied" : "Copy details"}
    </button>
  );
}
