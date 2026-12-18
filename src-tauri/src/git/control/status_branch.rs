//! The branch line of `git status --branch`, so one git process reports the branch, its upstream
//! divergence and the changes. On Windows every spawned git costs a process start plus a scan.

/// Branch facts read from the `## …` header of porcelain v1 output.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct StatusBranch {
    /// The local branch, or `None` when HEAD is detached.
    pub name: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

const HEADER_PREFIX: &[u8] = b"## ";
const DETACHED_HEADER: &str = "HEAD (no branch)";
/// Git 2.x says "No commits yet on", older releases "Initial commit on".
const UNBORN_PREFIXES: [&str; 2] = ["No commits yet on ", "Initial commit on "];
const UPSTREAM_SEPARATOR: &str = "...";
const TRACKING_OPEN: &str = " [";
const AHEAD_PREFIX: &str = "ahead ";
const BEHIND_PREFIX: &str = "behind ";

/// Splits the header off `git status --porcelain=v1 -z --branch` output. Returns the branch facts
/// (when the output starts with a header) and the entries that follow it.
pub(crate) fn split_header(output: &[u8]) -> (Option<StatusBranch>, &[u8]) {
    if !output.starts_with(HEADER_PREFIX) {
        return (None, output);
    }
    let end = output
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(output.len());
    let header = String::from_utf8_lossy(&output[HEADER_PREFIX.len()..end]);
    let rest = output.get(end + 1..).unwrap_or(&[]);
    (Some(parse_header(&header)), rest)
}

fn parse_header(header: &str) -> StatusBranch {
    let (head, tracking) = match header.split_once(TRACKING_OPEN) {
        Some((head, tracking)) => (head, tracking.trim_end_matches(']')),
        None => (header, ""),
    };
    let name = (head != DETACHED_HEADER).then(|| {
        let local = UNBORN_PREFIXES
            .iter()
            .find_map(|prefix| head.strip_prefix(prefix))
            .unwrap_or(head);
        local
            .split_once(UPSTREAM_SEPARATOR)
            .map_or(local, |(branch, _)| branch)
            .to_string()
    });
    let mut branch = StatusBranch {
        name,
        ..StatusBranch::default()
    };
    for part in tracking.split(", ") {
        if let Some(count) = part.strip_prefix(AHEAD_PREFIX) {
            branch.ahead = count.parse().unwrap_or(0);
        } else if let Some(count) = part.strip_prefix(BEHIND_PREFIX) {
            branch.behind = count.parse().unwrap_or(0);
        }
    }
    branch
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(name: &str, ahead: u32, behind: u32) -> StatusBranch {
        StatusBranch {
            name: Some(name.to_string()),
            ahead,
            behind,
        }
    }

    #[test]
    fn reads_branch_upstream_and_divergence() {
        let (header, rest) =
            split_header(b"## feat/x...origin/feat/x [ahead 2, behind 13]\0M  a.txt\0");
        assert_eq!(header, Some(named("feat/x", 2, 13)));
        assert_eq!(rest, b"M  a.txt\0");
    }

    #[test]
    fn reads_one_sided_and_gone_upstreams() {
        assert_eq!(
            split_header(b"## main...origin/main [behind 4]\0").0,
            Some(named("main", 0, 4))
        );
        assert_eq!(
            split_header(b"## main...origin/main [gone]\0").0,
            Some(named("main", 0, 0))
        );
        assert_eq!(split_header(b"## main\0").0, Some(named("main", 0, 0)));
    }

    #[test]
    fn reads_unborn_and_detached_heads() {
        assert_eq!(
            split_header(b"## No commits yet on main\0").0,
            Some(named("main", 0, 0))
        );
        assert_eq!(
            split_header(b"## Initial commit on dev\0").0,
            Some(named("dev", 0, 0))
        );
        assert_eq!(
            split_header(b"## HEAD (no branch)\0?? new.txt\0"),
            (Some(StatusBranch::default()), &b"?? new.txt\0"[..])
        );
    }

    #[test]
    fn leaves_output_without_a_header_alone() {
        assert_eq!(split_header(b"?? new.txt\0"), (None, &b"?? new.txt\0"[..]));
    }
}
