## New

- **A setting for formulas written with dollar signs.** Settings > User has "Inline Maths With Dollar Signs", on by default. Turn it off and `$x^2$` stays text; `\(x^2\)` and `$$x^2$$` still become formulas.

## Fixes

- **Prices and shell variables are no longer turned into formulas.** "It costs $5 and the hotel $120" and "echo $HOME then echo $PATH" stay as written. A pair of dollar signs is a formula only when there is no space inside the edges and no digit straight after the closing one.
- **`\(x^2\)` now shows as a formula.** It used to show as plain text in brackets.
- **Copying a formula copies its source.** Select text that includes a rendered formula and copy: the clipboard gets `$x^2$` (or `$$…$$` for a display formula) instead of scrambled glyphs.
