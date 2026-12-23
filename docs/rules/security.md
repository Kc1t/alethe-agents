# Security

Read this before you change `tauri.conf.json`, `spawn_pty` or anything that starts a process,
code that renders input from disk or the network, or code that handles tokens.

- **CSP:** `tauri.conf.json` ships a strict Content Security Policy (`script-src 'self'`,
  `worker-src 'none'`), asserted literally by `src/securityPolicy.test.ts`. Any change there is a
  deliberate, reviewed one.
- **Untrusted input:** treat anything rendered from disk or the network as untrusted. The webview
  still has full IPC access, so injected content can call the backend.
- **Process spawning:** `spawn_pty` runs a shell with a command and arguments that come from the
  frontend. Validate input on the frontend before spawning.
- **Tokens:** OAuth tokens (Spotify, Claude) are stored in plaintext in app data. Never log them or
  expose them in the UI, diagnostics, or error messages.
