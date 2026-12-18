//! The per-file diff summary between two refs, plus the worktree's uncommitted changes.

use super::process::{checked_output, repository_root};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSummaryEntry {
    pub path: String,
    /// First letter of git's `--name-status`: A(dded)/M(odified)/D(eleted)/R(enamed)/...
    pub status: String,
    pub additions: Option<usize>,
    pub deletions: Option<usize>,
}

/// Files Alethe writes into a worktree itself (opencode.json, GSD config, `.planning/goal.md`).
pub(super) fn is_alethe_infra_path(path: &str) -> bool {
    path.starts_with(".planning/") || path.starts_with(".opencode/") || path == "opencode.json"
}

/// Uncommitted changes from `git status --porcelain` (staged, unstaged and untracked).
pub(super) fn uncommitted_entries(worktree_path: &Path) -> Vec<DiffSummaryEntry> {
    if !worktree_path.is_dir() {
        return Vec::new();
    }
    let Ok(output) = checked_output(
        worktree_path,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    ) else {
        return Vec::new();
    };
    let fields: Vec<&[u8]> = output.stdout.split(|b| *b == 0).collect();
    let mut entries = Vec::new();
    let mut i = 0;
    while i < fields.len() {
        let field = fields[i];
        i += 1;
        if field.len() < 3 {
            continue;
        }
        let x = field[0] as char;
        let y = field[1] as char;
        let path = String::from_utf8_lossy(&field[3..]).into_owned();
        let renamed = matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C');
        if renamed && i < fields.len() {
            i += 1;
        }

        // "working tree" (y); untracked ("??") vira "A" (adicionado).
        let status = if x == '?' && y == '?' {
            'A'
        } else if y != ' ' {
            y
        } else {
            x
        };
        entries.push(DiffSummaryEntry {
            path,
            status: status.to_string(),
            additions: None,
            deletions: None,
        });
    }
    entries
}

pub(super) fn git_diff_summary_inner(
    repo_root: String,
    source: String,
    target: String,
    worktree_path: Option<String>,
) -> Result<Vec<DiffSummaryEntry>, String> {
    let root = repository_root(&repo_root)?;
    let range = format!("{target}...{source}");
    let output = checked_output(&root, &["diff", "--name-status", "-z", &range])?;
    let raw = String::from_utf8_lossy(&output.stdout);

    // Collect numstat for exact added/removed line counts
    let mut numstat_map: std::collections::HashMap<String, (usize, usize)> =
        std::collections::HashMap::new();
    if let Ok(numstat_output) = checked_output(&root, &["diff", "--numstat", "-z", &range]) {
        let numstat_raw = String::from_utf8_lossy(&numstat_output.stdout);
        let parts: Vec<&str> = numstat_raw.split('\0').filter(|s| !s.is_empty()).collect();
        let mut idx = 0;
        while idx < parts.len() {
            let line = parts[idx];
            idx += 1;
            let tokens: Vec<&str> = line.split_whitespace().collect();
            if tokens.len() >= 3 {
                let adds = tokens[0].parse::<usize>().unwrap_or(0);
                let dels = tokens[1].parse::<usize>().unwrap_or(0);
                let file_path = tokens[2..].join(" ");
                numstat_map.insert(file_path, (adds, dels));
            } else if tokens.len() == 2 && idx < parts.len() {
                let adds = tokens[0].parse::<usize>().unwrap_or(0);
                let dels = tokens[1].parse::<usize>().unwrap_or(0);
                let file_path = parts[idx].to_string();
                idx += 1;
                numstat_map.insert(file_path, (adds, dels));
            }
        }
    }

    let fields: Vec<&str> = raw.split('\0').filter(|s| !s.is_empty()).collect();
    let mut entries = Vec::new();
    let mut i = 0;
    while i < fields.len() {
        let status = fields[i].chars().next().unwrap_or('M').to_string();
        i += 1;
        if i >= fields.len() {
            break;
        }
        let mut path = fields[i].to_string();
        i += 1;
        if status.starts_with('R') || status.starts_with('C') {
            if i >= fields.len() {
                break;
            }
            path = fields[i].to_string();
            i += 1;
        }
        let (additions, deletions) = numstat_map
            .get(&path)
            .map(|(a, d)| (Some(*a), Some(*d)))
            .unwrap_or((None, None));
        entries.push(DiffSummaryEntry {
            path,
            status,
            additions,
            deletions,
        });
    }

    if let Some(worktree) = worktree_path {
        let mut seen: std::collections::HashSet<String> =
            entries.iter().map(|e| e.path.clone()).collect();
        for entry in uncommitted_entries(Path::new(&worktree)) {
            if seen.insert(entry.path.clone()) {
                entries.push(entry);
            }
        }
    }

    entries.retain(|entry| !is_alethe_infra_path(&entry.path));

    Ok(entries)
}
