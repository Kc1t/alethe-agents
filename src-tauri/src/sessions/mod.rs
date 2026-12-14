//! Session discovery and tracking per agent provider (Claude, Codex, OpenCode, Cursor, Antigravity).

pub(crate) mod antigravity;
pub(crate) mod claude;
pub(crate) mod codex;
pub(crate) mod cursor;
pub(crate) mod opencode;
pub(crate) mod watcher;
