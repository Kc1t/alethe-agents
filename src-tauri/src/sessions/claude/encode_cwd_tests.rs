use super::{encode_cwd_for_claude, matching_project_dirs, CLAUDE_DIR_NAME_LIMIT};

#[test]
fn folds_spaces_underscores_and_punctuation() {
    assert_eq!(
        encode_cwd_for_claude(r"D:\kauam\Documents\Github\Projects\Alethe Game"),
        "D--kauam-Documents-Github-Projects-Alethe-Game"
    );
    assert_eq!(
        encode_cwd_for_claude(r"D:\kauam\Documents\Github\Verzel\app_cartao_avenida"),
        "D--kauam-Documents-Github-Verzel-app-cartao-avenida"
    );
    assert_eq!(encode_cwd_for_claude("/srv/a@b+c#(d)"), "-srv-a-b-c--d-");
}

#[test]
fn folds_one_hyphen_per_utf16_unit() {
    assert_eq!(encode_cwd_for_claude(r"C:\Users\João"), "C--Users-Jo-o");
    assert_eq!(encode_cwd_for_claude("/tmp/a😀b"), "-tmp-a--b");
}

#[test]
fn keeps_the_separator_of_a_drive_or_filesystem_root() {
    assert_eq!(encode_cwd_for_claude(r"D:\"), "D--");
    assert_eq!(encode_cwd_for_claude("/"), "-");
}

#[test]
fn finds_the_hashed_directory_of_an_overlong_path() {
    let root = std::env::temp_dir().join(format!(
        "alethe-claude-dirs-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let encoded = format!("-home-{}", "a".repeat(CLAUDE_DIR_NAME_LIMIT + 40));
    let stored = root.join(format!("{}-1x2y3z", &encoded[..CLAUDE_DIR_NAME_LIMIT]));
    let sibling = root.join(format!("{}b-9z", &encoded[..CLAUDE_DIR_NAME_LIMIT - 1]));
    std::fs::create_dir_all(&stored).unwrap();
    std::fs::create_dir_all(&sibling).unwrap();

    let found = matching_project_dirs(&root, &encoded);

    let _ = std::fs::remove_dir_all(&root);
    assert_eq!(found, vec![stored]);
}

#[test]
fn folds_the_dot_of_a_worktree_path() {
    assert_eq!(
        encode_cwd_for_claude("/home/user/repo/.alethe/worktrees/cl-a1b2c3"),
        "-home-user-repo--alethe-worktrees-cl-a1b2c3"
    );
}

#[test]
fn a_path_without_a_dot_is_unaffected() {
    assert_eq!(encode_cwd_for_claude("/home/user/repo"), "-home-user-repo");
}

#[test]
fn a_guest_path_encodes_the_way_the_distro_side_claude_wrote_it() {
    assert_eq!(
        encode_cwd_for_claude("/home/dev/projects/app"),
        "-home-dev-projects-app"
    );
}

#[test]
fn trailing_separator_is_dropped() {
    assert_eq!(encode_cwd_for_claude("/tmp/x/"), "-tmp-x");
    assert_eq!(
        encode_cwd_for_claude(r"C:\Users\dev\Projeto Demanda Review"),
        "C--Users-dev-Projeto-Demanda-Review"
    );
    assert_eq!(
        encode_cwd_for_claude("/home/dev/my_app ção"),
        "-home-dev-my-app---o"
    );
}
