## Fixes

- After a compaction the editor keeps telling the model about its folder, repository and machine. That block was attached to the first message, which the summary replaces, so it was lost at the first compaction. It now leads the summary, with any change of folder or shell and the last date notice.
