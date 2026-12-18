# Persistence and data contracts

Read this before you change `projects.json`, a persisted store, backups, profiles, or Cloud sync.

- **`projects.json` is written debounced and atomically** (write to a temporary file, then rename
  over the original). Preserve that pattern for any file the app persists.
- **The `projects.json` schema is versioned.** When you change its shape, add the migration and
  backfill in `src/stores/projectsStore.migrations.ts` and cover it with a test.
- **`projectsStore` is the single owner of persisted state.** `uiStore` and feature stores hold
  ephemeral state only.
- **Local data** lives in `%APPDATA%/Alethe/` on Windows: profiles, `projects.json`, scrollback
  `*.bin`, and `spawn.log`.
- **Data the Mac app also reads is a contract.** Changes to synced or persisted data (Cloud sync,
  migrations, profiles, keyring, backups) are kind `contract` in
  [`docs/MAC_PORT.md`](../MAC_PORT.md) and are ported first.
