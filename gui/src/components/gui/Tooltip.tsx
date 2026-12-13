import {
  Children,
  cloneElement,
  isValidElement,
  CSSProperties,
  ReactElement,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import ReactDOM from "react-dom";
import { ITooltip, PlacesType, Tooltip, TooltipRefProps } from "react-tooltip";
import { vscBackground, vscForeground } from "..";
import { varWithFallback } from "../../styles/theme";
import { fontSize } from "../../util";

// Needed to override styles in react-tooltip
const TooltipStyles: CSSProperties = {
  fontSize: fontSize(-4),
  backgroundColor: vscBackground,
  outline: `0.5px solid ${varWithFallback("description")}`,
  color: vscForeground,
  padding: "4px 8px",
  zIndex: 1000,
  maxWidth: "80vw",
  textAlign: "center",
  // react-tooltip already sets this for non-clickable tooltips; stating it here
  // keeps a tooltip from ever trapping hover if that default changes.
  pointerEvents: "none",
};

/** Default show delay, in ms. */
export const DEFAULT_TOOLTIP_DELAY_MS = 200;

/**
 * Show delay for tooltips beside the prompt input. A resting cursor passes
 * through the 200ms default constantly; roughly half a second (the usual OS
 * hover delay) means the tooltip only appears when someone is actually
 * waiting for it.
 */
export const PROMPT_TOOLTIP_DELAY_MS = 600;

/** Extra gap, in px, between a prompt-area anchor and its tooltip. */
const PROMPT_TOOLTIP_OFFSET = 14;

/**
 * The prompt editor sits above its toolbar, so a tooltip placed on top of a
 * toolbar button lands on the text being typed. Flip those to the bottom;
 * react-tooltip flips back by itself when there is no room below.
 */
export function placeAwayFromPrompt(place: PlacesType = "top"): PlacesType {
  if (place === "top") return "bottom";
  if (place === "top-start") return "bottom-start";
  if (place === "top-end") return "bottom-end";
  return place;
}

/**
 * A button that holds only an icon has no name; its tooltip text is the name a
 * screen reader should hear. Nothing is added to a child that has a name, text
 * of its own, or is not a button.
 */
/** Whether a React subtree holds text (so the button already has a name). */
function hasText(node: ReactNode): boolean {
  return Children.toArray(node).some(
    (c) =>
      typeof c === "string" ||
      typeof c === "number" ||
      (isValidElement(c) &&
        typeof c.type === "string" &&
        hasText((c.props as { children?: ReactNode }).children)),
  );
}

function nameFromTooltip(
  child: ReactElement<ChildProps>,
  content: ReactNode,
): { "aria-label"?: string } {
  if (typeof content !== "string" || !content.trim()) return {};
  const { props, type } = child;
  const isButton =
    type === "button" ||
    (typeof type !== "string" &&
      /button/i.test((type as { displayName?: string }).displayName ?? ""));
  if (!isButton || props["aria-label"] || props["aria-labelledby"]) return {};
  return hasText(props.children) ? {} : { "aria-label": content };
}

type ChildProps = {
  "data-tooltip-id"?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  children?: ReactNode;
};

export function ToolTip({
  children,
  content,
  nearPrompt = false,
  place,
  delayShow,
  offset,
  afterShow,
  afterHide,
  ...props
}: Omit<ITooltip, "id" | "children" | "content"> & {
  content: ITooltip["children"];
  children: ReactElement<ChildProps>;
  /**
   * Set for controls beside the prompt input. The tooltip opens away from the
   * editor, waits longer to show, and stands clear of the anchor.
   */
  nearPrompt?: boolean;
}) {
  const tooltipId = useId();
  const tooltipRef = useRef<TooltipRefProps>(null);
  const [open, setOpen] = useState(false);

  // react-tooltip closes on Escape, scroll and click but has no typing event.
  // Only listen while this tooltip is showing.
  const closeOnKey = useCallback(() => tooltipRef.current?.close(), []);
  useEffect(() => {
    if (!open) return;
    document.addEventListener("keydown", closeOnKey, true);
    return () => document.removeEventListener("keydown", closeOnKey, true);
  }, [open, closeOnKey]);

  const combinedStyles = {
    ...TooltipStyles,
    ...props.style,
  };

  const tooltipPortalDiv = document.getElementById("tooltip-portal-div");

  const childrenWithTooltipId = cloneElement(children, {
    "data-tooltip-id": tooltipId,
    ...nameFromTooltip(children, content),
  });

  return (
    <>
      {childrenWithTooltipId}
      {tooltipPortalDiv &&
        ReactDOM.createPortal(
          <Tooltip
            {...props}
            ref={tooltipRef}
            id={tooltipId}
            noArrow
            style={combinedStyles}
            opacity={1}
            place={nearPrompt ? placeAwayFromPrompt(place) : place}
            offset={offset ?? (nearPrompt ? PROMPT_TOOLTIP_OFFSET : undefined)}
            delayShow={
              delayShow ??
              (nearPrompt ? PROMPT_TOOLTIP_DELAY_MS : DEFAULT_TOOLTIP_DELAY_MS)
            }
            closeEvents={{ mouseleave: true, blur: true, click: true }}
            globalCloseEvents={{
              escape: true,
              scroll: true,
              clickOutsideAnchor: true,
            }}
            afterShow={() => {
              setOpen(true);
              afterShow?.();
            }}
            afterHide={() => {
              setOpen(false);
              afterHide?.();
            }}
          >
            {content}
          </Tooltip>,
          tooltipPortalDiv,
        )}
    </>
  );
}
