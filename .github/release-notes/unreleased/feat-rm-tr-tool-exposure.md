## Behaviour changes

- What an MCP server says about its own tools is cleaned before the model sees it, in the editor and in `cn`: invisible and direction-changing characters and HTML comments are removed, a tool description is cut at 1,024 characters and a parameter description at 512. The editor lists what was cut or removed under the server's name when the configuration loads.
