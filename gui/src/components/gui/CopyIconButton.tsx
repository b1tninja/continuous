import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardIcon,
} from "@heroicons/react/24/outline";
import { useContext, useState } from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import useCopy from "../../hooks/useCopy";
import { isJetBrains } from "../../util";
import { announce } from "../a11y/announcer";
import {
  type ClipboardFlavors,
  writeClipboardFlavors,
} from "../../util/copyAsMarkdown";
import { markdownToCopyFlavors, markdownToPlain } from "../../util/copyFlavors";
import HeaderButtonWithToolTip from "./HeaderButtonWithToolTip";

interface CopyIconButtonProps {
  /**
   * Copied as text. When `markdown` is set, `text` is the Markdown source:
   * the button copies it formatted (HTML, with the Markdown as plain text)
   * and its menu offers Copy as Markdown and Copy as text.
   */
  text: string | (() => string);
  markdown?: boolean;
  tabIndex?: number;
  /** Join the message toolbar's roving tabindex. */
  roving?: boolean;
  checkIconClassName?: string;
  clipboardIconClassName?: string;
  tooltipPlacement?: "top" | "bottom";
}

const ITEM_CLASS =
  "flex min-h-6 w-full cursor-pointer items-center border-none bg-transparent px-2 text-left text-xs text-foreground data-[focus]:bg-list-active data-[focus]:text-list-active-foreground";

function readText(text: string | (() => string)): string {
  return typeof text === "string" ? text : text();
}

export type CopyFlavorChoice = "formatted" | "markdown" | "text";

/** The menu, in order. The first is what the button itself does. */
export const COPY_CHOICES: {
  choice: CopyFlavorChoice;
  label: string;
  detail: string;
}[] = [
  {
    choice: "formatted",
    label: "Copy (default)",
    detail: "Formatted, for Word, Outlook, Docs and Slack",
  },
  {
    choice: "markdown",
    label: "Copy as Markdown",
    detail: "The source, for GitHub and editors",
  },
  { choice: "text", label: "Copy as text", detail: "No formatting marks" },
];

/** What each choice writes, from the message's Markdown source. */
export function flavorsForChoice(
  choice: CopyFlavorChoice,
  markdown: string,
): ClipboardFlavors {
  if (choice === "markdown") return { plain: markdown };
  if (choice === "text") return { plain: markdownToPlain(markdown) };
  // Markdown in text/plain: an app that takes only text (an editor, a
  // terminal, a GitHub comment box) gets the source, the rest the HTML
  const flavors = markdownToCopyFlavors(markdown);
  return { plain: flavors.markdown, html: flavors.html, markdown };
}

export function CopyIconButton({
  text,
  markdown,
  tabIndex,
  roving,
  checkIconClassName = "h-4 w-4 text-green-400",
  clipboardIconClassName = "h-4 w-4 text-gray-400",
  tooltipPlacement = "bottom",
}: CopyIconButtonProps) {
  const { copyText, copied } = useCopy(text);
  const ideMessenger = useContext(IdeMessengerContext);
  const [menuCopied, setMenuCopied] = useState(false);
  const showMenu = markdown === true;
  const copiedNow = showMenu ? menuCopied : copied;

  const write = async (choice: CopyFlavorChoice) => {
    const result = await writeClipboardFlavors(
      flavorsForChoice(choice, readText(text)),
      {
        jetBrains: isJetBrains(),
        post: (payload) => ideMessenger.post("copyText", payload),
      },
    );
    if (!result) {
      announce("Could not copy. The clipboard is blocked.");
      return;
    }
    setMenuCopied(true);
    if (choice === "markdown") announce("Copied as Markdown");
    else if (choice === "text") announce("Copied as text");
    else if (result === "rich") announce("Copied with formatting");
    else {
      announce(
        "Copied as Markdown text. This window does not accept formatted copies.",
      );
    }
    setTimeout(() => setMenuCopied(false), 2000);
  };

  const icon = copiedNow ? (
    <CheckIcon className={checkIconClassName} />
  ) : (
    <ClipboardIcon className={clipboardIconClassName} />
  );

  if (!showMenu) {
    return (
      <HeaderButtonWithToolTip
        tooltipPlacement={tooltipPlacement}
        tabIndex={tabIndex}
        roving={roving}
        text={copied ? "Copied" : "Copy"}
        onClick={copyText}
      >
        {icon}
      </HeaderButtonWithToolTip>
    );
  }

  return (
    <>
      <HeaderButtonWithToolTip
        tooltipPlacement={tooltipPlacement}
        roving={roving}
        text={copiedNow ? "Copied" : "Copy (formatted)"}
        onClick={() => void write("formatted")}
      >
        {icon}
      </HeaderButtonWithToolTip>
      <Menu as="div" className="relative flex">
        <MenuButton
          type="button"
          data-roving={roving ? "" : undefined}
          aria-label="Copy options"
          data-testid="copy-message-menu"
          className="flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded border-none bg-transparent p-0.5 text-description-muted hover:bg-input focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-focus"
        >
          <ChevronDownIcon className="h-3 w-3" aria-hidden="true" />
        </MenuButton>
        <MenuItems
          anchor="top end"
          className="z-[200000] flex w-max min-w-44 flex-col rounded border border-solid border-border bg-vsc-input-background py-1 shadow-md outline-none"
        >
          {COPY_CHOICES.map(({ choice, label, detail }) => (
            <MenuItem key={choice}>
              <button
                type="button"
                className={ITEM_CLASS}
                data-testid={`copy-message-${choice}`}
                aria-label={`${label}: ${detail}`}
                onClick={() => void write(choice)}
              >
                <span className="flex flex-col py-0.5">
                  <span>{label}</span>
                  <span className="text-2xs text-description-muted">
                    {detail}
                  </span>
                </span>
              </button>
            </MenuItem>
          ))}
        </MenuItems>
      </Menu>
    </>
  );
}
