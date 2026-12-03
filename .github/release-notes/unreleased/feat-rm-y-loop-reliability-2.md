## New

- Loop mode writes a progress file, `.continuous/plans/<plan>.<loop>.progress.md`, with one block each time an item ends: its status, attempts, the check command and the last 20 lines of its output, the files git shows as changed, the item's report and the next item. Secrets are removed before it is written, and the file is capped at 60,000 characters (the oldest blocks go first). The loop only writes it; it never reads it back.
