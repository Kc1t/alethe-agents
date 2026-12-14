//! The commit history for the Version Control panel's graph.

use super::process::{checked_output, repository_root};
use serde::Serialize;

/// A commit from history, for the commit graph on the Version Control panel
/// — the lane/column calculation is always client-side (`git log` itself
/// doesn't return ready-made graph coordinates; VSCode/gitk do the same
/// calculation on the client from hash→parents), so here we just return the
/// raw data.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitEntry {
    pub hash: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    /// Seconds since epoch (`%at`, the same format `git log` uses).
    pub timestamp: i64,
    pub subject: String,
    /// Branches/tags pointing at this commit (`%D`), empty when none.
    pub refs: Vec<String>,
}

/// Field separator unlikely to appear in a commit's name/e-mail/subject —
/// same problem as the `-z` on `git diff --name-status` above, except here
/// `-z` would also replace the separator BETWEEN commits, and `%s` (subject)
/// is already guaranteed to be a single line by git's own convention, so a
/// plain (non-NUL) field separator combined with a normal newline between
/// commits already resolves this without ambiguity.
pub(super) const LOG_GRAPH_FIELD_SEP: char = '\u{1f}';

/// Recognizes `alethe/agent-<id>` and `alethe/merge-<id>` (with or without a
/// decoration prefix like `HEAD -> `/`tag: `/`origin/`) — the ephemeral
/// branches that Alethe itself creates and deletes in worktree/merge flows,
/// never real branches from the user's point of view.
pub(super) fn is_ephemeral_ref(raw: &str) -> bool {
    let name = raw
        .strip_prefix("HEAD -> ")
        .or_else(|| raw.strip_prefix("tag: "))
        .unwrap_or(raw);
    let name = name.strip_prefix("origin/").unwrap_or(name);
    name.starts_with("alethe/agent-") || name.starts_with("alethe/merge-")
}

pub(super) fn git_log_graph_inner(
    repo: String,
    max_count: u32,
) -> Result<Vec<GitCommitEntry>, String> {
    let root = repository_root(&repo)?;
    let format_arg = format!(
        "--format=%H{sep}%P{sep}%an{sep}%ae{sep}%at{sep}%s{sep}%D",
        sep = LOG_GRAPH_FIELD_SEP
    );
    // `--branches --tags` (not `--all`): shows the user's real branches/tags
    // in the graph — without this, the log falls back to just HEAD's history
    // and any other branch simply disappears from the UI. The `--exclude`
    // flags strip out only the EPHEMERAL branches that Alethe itself creates
    // and discards for worktree/merge flows (`alethe/agent-<id>`,
    // `alethe/merge-<id>` — see worktrees.rs/conflict_resolution.rs), which
    // aren't real branches from the user's point of view and would only
    // pollute the graph with isolated lanes with no connecting line.
    //
    // `--topo-order`: WITHOUT this, `git log` orders by commit DATE, not
    // topologically — a commit can appear in the list before its own parent
    // whenever there's any timestamp discrepancy between them (common here:
    // AI agents running at different times, rebases, diverging machine
    // clocks). The frontend's lane algorithm (`buildGraphRows`,
    // GitGraphList.tsx) assumes a commit ALWAYS appears before any of its
    // parents in the list — when that breaks, that branch's lane never finds
    // its still-"pending" parent and the line simply stops, looking like an
    // isolated stub that "goes back to main" without ever truly connecting.
    // `--topo-order` guarantees that invariant (children always before
    // parents), the same way GitLens/gitk do.
    let mut args = vec![
        "log",
        "--topo-order",
        "--exclude=refs/heads/alethe/agent-*",
        "--exclude=refs/heads/alethe/merge-*",
        "--branches",
        "--tags",
        &format_arg,
    ];
    let max_count_str;
    if max_count > 0 {
        max_count_str = format!("--max-count={max_count}");
        args.push(&max_count_str);
    }
    let output = checked_output(&root, &args)?;
    let stdout = String::from_utf8_lossy(&output.stdout);

    let entries = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| {
            let mut fields = line.split(LOG_GRAPH_FIELD_SEP);
            let hash = fields.next()?.to_string();
            let parents = fields
                .next()?
                .split_whitespace()
                .map(|s| s.to_string())
                .collect();
            let author_name = fields.next()?.to_string();
            let author_email = fields.next()?.to_string();
            let timestamp = fields.next()?.trim().parse().ok()?;
            let subject = fields.next()?.to_string();
            let refs_raw = fields.next().unwrap_or("").trim();
            // `--exclude` only affects which commits `log` TRAVERSES, not the
            // decoration (`%D`) of a commit that's still reachable through
            // another included ref — if an ephemeral Alethe branch points at
            // the SAME commit that's already on `main` (common after a
            // --ff-only merge, where no new commit is created), its name
            // still shows up as a badge even though it was excluded from the
            // traversal. Filter it out again here, on the decoration itself.
            let refs = if refs_raw.is_empty() {
                Vec::new()
            } else {
                refs_raw
                    .split(", ")
                    .map(|s| s.trim().to_string())
                    .filter(|r| !is_ephemeral_ref(r))
                    .collect()
            };
            Some(GitCommitEntry {
                hash,
                parents,
                author_name,
                author_email,
                timestamp,
                subject,
                refs,
            })
        })
        .collect();

    Ok(entries)
}
