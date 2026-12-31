# Security policy
This is a library, not a hosted service. It has no credentials, telemetry or persistent cache. Its caller must validate and authorize media sources; this module accepts HTTP(S) URLs, and is not an SSRF protection layer or a content validator. Do not run server-side with untrusted URLs or authenticated/private endpoints. In browsers, CORS and HTTPS remain applicable. Restrict Content-Security-Policy as appropriate for trusted hosts.

The maintainer should enable GitHub private vulnerability reporting; use the repository Security tab for confidential reports when that feature is enabled. Do not post exploit details, private media URLs, recordings or tokens in public issues. Until that is available there is no public private reporting channel. No guaranteed response time.
