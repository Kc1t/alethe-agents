use super::VoiceHookedPtys;

#[test]
fn a_voice_hook_file_records_its_planner_and_a_plain_one_does_not() {
    let hooked = VoiceHookedPtys::default();
    hooked.note("pty-voice", true);
    hooked.note("pty-plain", false);
    assert_eq!(hooked.list(), vec!["pty-voice".to_string()]);
}

#[test]
fn a_plain_rewrite_for_the_same_planner_forgets_it() {
    let hooked = VoiceHookedPtys::default();
    hooked.note("pty-1", true);
    hooked.note("pty-1", false);
    assert!(hooked.list().is_empty());
}
