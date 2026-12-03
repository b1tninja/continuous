## New

- When the agent reads a web page, the result now ends with a short list of the page's links (up to 20, with their names), so it can follow a documentation page to the next one. Each address is still checked and asked about like any other fetch, and the list is marked untrusted along with the page.

## Behaviour changes

- A trusted domain no longer lets the agent read a site where anyone can publish without asking: Hugging Face, `raw.githubusercontent.com`, gist and paste sites, cloud object storage and sites such as `*.github.io`. Those reads ask even when you trust the name, and a redirect from a trusted site to one of them is not followed.
