use super::{bearer_token, find_headers_end, header_value, question_answer_input};

#[test]
fn every_static_asset_fits_the_asset_limit() {
    for asset in [
        include_str!("../../../remote/index.html"),
        include_str!("../../../remote/app.js"),
        include_str!("../../../remote/locales.js"),
        include_str!("../../../remote/app.css"),
    ] {
        assert!(asset.len() <= super::super::MAX_STATIC_ASSET);
    }
}
use crate::agents::handoff::{RemoteQuestion, RemoteQuestionOption};

#[test]
fn request_headers_end_is_detected_across_chunks() {
    assert_eq!(find_headers_end(b"GET / HTTP/1.1\r\n\r\nbody"), Some(14));
    assert_eq!(find_headers_end(b"GET / HTTP/1.1\r\n"), None);
}

#[test]
fn header_lookup_is_case_insensitive() {
    let head = "POST /api/pair HTTP/1.1\r\nContent-Length: 42\r\nAuthorization: Bearer abc";

    assert_eq!(header_value(head, "content-length"), Some("42".into()));
    assert_eq!(bearer_token(head), "abc");
}

#[test]
fn interactive_answers_become_terminal_navigation() {
    let questions = vec![RemoteQuestion {
        id: "scope".into(),
        header: "Scope".into(),
        question: "Which scope?".into(),
        multi_select: false,
        options: vec![
            RemoteQuestionOption {
                label: "Focused".into(),
                description: String::new(),
            },
            RemoteQuestionOption {
                label: "Broad".into(),
                description: String::new(),
            },
        ],
    }];
    let input = question_answer_input(&questions, &[vec![1]], &[]).expect("valid answer");
    assert!(input.ends_with("\x1b[B\r"));
    assert!(question_answer_input(&questions, &[vec![2]], &[]).is_err());
    assert!(question_answer_input(&questions, &[], &[]).is_err());
    let custom = question_answer_input(&questions, &[vec![]], &[Some("A custom scope".into())])
        .expect("custom answer");
    assert!(custom.ends_with("\x1b[B\x1b[B\rA custom scope\r"));
}
