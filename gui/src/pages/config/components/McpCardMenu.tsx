import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { EllipsisVerticalIcon } from "@heroicons/react/24/outline";
import { type ReactNode, type Ref, useEffect, useRef } from "react";
import {
  defaultBorderRadius,
  vscCommandCenterInactiveBorder,
} from "../../../components";
import { useFontSize } from "../../../components/ui/font";

/*
  The actions menu of an MCP server card, as the WAI-ARIA menu button
  pattern: Enter or Space opens it, the arrow keys move, Enter runs the item
  and Escape returns focus to the button. It looks like the listbox it
  replaced, whose items ran only on a click.
*/

export function McpCardMenu({
  label,
  buttonRef,
  children,
}: {
  label: string;
  buttonRef: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const fontSize = useFontSize(-3);
  return (
    <Menu>
      <MenuButton
        ref={buttonRef}
        aria-label={label}
        className="m-0 flex flex-1 cursor-pointer flex-row items-center gap-1 border border-solid border-border bg-vsc-input-background px-1 py-0.5 text-left text-vsc-foreground transition-colors duration-200"
        style={{ fontSize, borderRadius: defaultBorderRadius }}
      >
        <EllipsisVerticalIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      </MenuButton>
      <MenuItems
        anchor="bottom end"
        className="flex w-max max-w-[400px] min-w-fit flex-col overflow-auto bg-vsc-input-background px-0 shadow-md outline-none [--anchor-padding:1px]"
        style={{
          border: `1px solid ${vscCommandCenterInactiveBorder}`,
          fontSize,
          borderRadius: defaultBorderRadius,
          zIndex: 200000,
        }}
      >
        {children}
      </MenuItems>
    </Menu>
  );
}

export function McpCardMenuItem({
  onSelect,
  children,
}: {
  onSelect: () => void;
  children: ReactNode;
}) {
  const fontSize = useFontSize(-3);
  return (
    <MenuItem>
      <button
        type="button"
        onClick={() => onSelect()}
        className="m-0 flex w-full cursor-pointer flex-row items-center justify-start gap-x-1.5 border-none bg-transparent px-2 py-1 text-left whitespace-nowrap text-foreground select-none hover:bg-list-active hover:text-list-active-foreground data-[focus]:bg-list-active data-[focus]:text-list-active-foreground"
        style={{ fontSize, fontFamily: "inherit" }}
      >
        {children}
      </button>
    </MenuItem>
  );
}

/**
 * Around a confirmation opened from the menu. The shared dialog leaves focus
 * behind it, so this moves focus to its first button (Cancel) once the menu
 * has closed, and hands focus back when Escape closes it.
 */
export function McpConfirmFocus({
  onEscape,
  children,
}: {
  onEscape: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => box.current?.querySelector("button")?.focus(),
      0,
    );
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape") onEscape();
      }}
    >
      {children}
    </div>
  );
}
