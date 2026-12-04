## Behaviour changes

- Recently blocked and the screen-reader announcement of an approval now write hidden and direction-changing characters out as code points (for example `⟦U+202E⟧`), as the approval card already does.

## Fixes

- The network jail's plain-HTTP proxy refuses a request whose `Host` header names a different host or port than the URL it was judged by.
