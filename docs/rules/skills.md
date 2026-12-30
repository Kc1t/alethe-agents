# Bundled skills

Read this before you touch the official `alethe` skill or anything under
`src-tauri/assets/skills/`.

- The official `alethe` skill (formerly `alethe-orchestrate`) is developed in
  [`Kc1t/alethe-orchestrate-skill`](https://github.com/Kc1t/alethe-orchestrate-skill). Change it
  there and push.
- Then run `npm run skill:sync` (or `npm run skill:sync -- --from <checkout>`). It vendors
  `skills/alethe/` into `src-tauri/assets/skills/alethe/` and rewrites the version and file list in
  `src-tauri/src/plugins/skills.rs`.
- **Never edit the vendored folder here.**
- When the skill ships `assets/providers.json`, the sync also copies it to
  `src/lib/playbooks/providers.json`, the playbooks editor's bundled catalog. Do not edit that copy.
- Official skills are listed in `BUNDLED_SKILLS` and install globally or into a project
  (`.claude/skills`, `.agents/skills`).
