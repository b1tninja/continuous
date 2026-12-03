/**
 * A rendered formula is a tree of positioned spans, so copying it as the
 * browser does gives its glyphs in a scrambled order. KaTeX also writes the
 * source into the formula (`annotation[encoding="application/x-tex"]`), and a
 * copy that touches a formula puts that source on the clipboard instead:
 * `$…$` for an inline one, `$$…$$` for a display one.
 */
const TEX = 'annotation[encoding="application/x-tex"]';

function sourceOf(formula: Element): string {
  const tex = (formula.querySelector(TEX)?.textContent ?? "").trim();
  return formula.closest(".katex-display") ? `$$\n${tex}\n$$` : `$${tex}$`;
}

/**
 * The text a copy of `selection` should put on the clipboard when it touches a
 * formula, or null when it touches none (the browser's own text is right then).
 */
export function copyTextWithFormulaSource(selection: Selection): string | null {
  if (selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);

  // A selection inside one formula copies that whole formula
  const start =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  const inside = start?.closest(".katex");
  if (inside) return sourceOf(inside);

  const holder =
    range.commonAncestorContainer.ownerDocument?.createElement("div");
  if (!holder) return null;
  holder.append(range.cloneContents());
  const formulas = holder.querySelectorAll(".katex");
  if (formulas.length === 0) return null;
  for (const formula of formulas) {
    // The clone has lost its parents: a display formula is its wrapper's only child
    const display = formula.parentElement?.classList.contains("katex-display");
    const tex = (formula.querySelector(TEX)?.textContent ?? "").trim();
    formula.replaceWith(display ? `$$\n${tex}\n$$` : `$${tex}$`);
  }
  return holder.textContent;
}
