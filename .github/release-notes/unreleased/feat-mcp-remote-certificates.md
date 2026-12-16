## New

- Remote (URL) MCP servers now have a **Certificates** group in the Add and Edit dialog, with the CA bundle and the system certificate store (Not set, Use it, Do not use it). Behind a company proxy that inspects TLS, a remote server can now be set up from the dialog; before, this needed a hand edit of `requestOptions` in the config file. The settings are saved beside the headers, shown again when you edit the server, and used by the Test button, so a certificate failure can be fixed and tested in the dialog. The Node proxy switch stays on local servers only.
