## Behaviour changes

- The index no longer includes minified bundles (`*.min.js`, `*.min.css`), source maps (`*.js.map`, `*.css.map`) and test snapshots (`*.snap`), which crowded out real code in search results.
- The Embed setting now says that no vectors are built unless you choose an embed model, and that the bundled all-MiniLM-L6-v2 was trained on natural-language pairs and reads only the first 256 word pieces of each chunk.

## Fixes

- Code snippets in a workspace folder whose name contains `_` or `%` (for example `my_app`) no longer pick up snippets from other folders such as `myXapp`.
- The index is now cleared and rebuilt when LanceDB reports its "Values length is less than the length" error; the pattern that should catch it never matched a real message.
