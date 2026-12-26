//! Drives the delegation core through the same MCP entry point Claude Code uses.
//!
//! The core is compiled directly rather than linked from `alethe_lib`: a Rust test binary carries
//! no application manifest, so linking the GUI stack makes it fail to start on Windows.
//!
//! Worker tests spawn real Codex processes and are ignored by default:
//! `cargo test --test orchestrator -- --ignored --test-threads=1`

#[path = "../src/orchestrator_core/mod.rs"]
mod orchestrator_core;

#[path = "orchestrator/briefing.rs"]
mod briefing;
#[path = "orchestrator/claude_workers.rs"]
mod claude_workers;
#[path = "orchestrator/cli_stand_ins.rs"]
mod cli_stand_ins;
#[path = "orchestrator/cli_workers.rs"]
mod cli_workers;
#[path = "orchestrator/codex.rs"]
mod codex;
#[path = "orchestrator/common.rs"]
mod common;
#[path = "orchestrator/fallbacks.rs"]
mod fallbacks;
#[path = "orchestrator/headroom.rs"]
mod headroom;
#[path = "orchestrator/jobs.rs"]
mod jobs;
#[path = "orchestrator/real_workers.rs"]
mod real_workers;
#[path = "orchestrator/roles.rs"]
mod roles;
#[path = "orchestrator/shells.rs"]
mod shells;
#[path = "orchestrator/status.rs"]
mod status;
#[path = "orchestrator/steering.rs"]
mod steering;
