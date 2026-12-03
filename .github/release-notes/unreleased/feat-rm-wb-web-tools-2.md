## Behaviour changes

- The documentation crawler now reads each site's `robots.txt` before it fetches a page. A page the site closes to the crawler (`Continuous-Crawler`) is skipped and its links are not followed. If a site's `robots.txt` cannot be reached (a server error), nothing on that site is crawled; a missing file (404) means no restriction.
- With the untrusted-text markers turned on (`experimental.spotlightUntrusted`), web search results are wrapped between the markers too, title and URL included, as fetched pages already are.
