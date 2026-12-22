use super::prompt_title;

#[test]
fn skips_wrapped_command_noise_and_keeps_real_prompts() {
    assert_eq!(
        prompt_title("<local-command-caveat>Caveat: The command below was run directly</local-command-caveat>"),
        None
    );
    assert_eq!(
        prompt_title("<local-command-stdout>ok</local-command-stdout>"),
        None
    );
    assert_eq!(
        prompt_title("<command-name>/usage</command-name>\n<command-message>usage</command-message>\n<command-args></command-args>"),
        Some("/usage".to_string())
    );
    assert_eq!(
        prompt_title("<command-name>/review</command-name><command-args>PR 12</command-args>"),
        Some("/review PR 12".to_string())
    );
    assert_eq!(
        prompt_title("<system-reminder>ctx</system-reminder>\nFix the login form"),
        Some("Fix the login form".to_string())
    );
    assert_eq!(prompt_title("  Fix it  "), Some("Fix it".to_string()));
    assert_eq!(
        prompt_title(
            "Fix it\n\n[Sent through Alethe by the agent in \"Shop\", on the person's behalf.]"
        ),
        Some("Fix it".to_string())
    );
}
