use super::process::{checked_output, repository_root};
use crate::agents::provider_common::run_blocking;

fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.chars().any(|c| c.is_whitespace() || c.is_control())
}

#[tauri::command]
pub async fn git_switch_branch(repo_root: String, branch: String) -> Result<(), String> {
    run_blocking("git_switch_branch", move || {
        if !valid_branch(&branch) {
            return Err("invalid_branch".to_string());
        }
        let root = repository_root(&repo_root)?;
        checked_output(&root, &["switch", &branch]).map(|_| ())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::valid_branch;

    #[test]
    fn rejects_branch_names_that_read_as_options() {
        assert!(valid_branch("feat/x"));
        assert!(!valid_branch("--orphan"));
        assert!(!valid_branch("a b"));
        assert!(!valid_branch(""));
    }
}
