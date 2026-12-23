use serde_json::{json, Value};

use super::super::link_box::{Direction, LinkBox, Purpose};
use super::object;

/// Produced by the macOS app: both must agree on every byte.
fn vector() -> Value {
    serde_json::from_str(include_str!(
        "../../../../tests/fixtures/computer-link-vector.json"
    ))
    .expect("vector")
}

fn text(vector: &Value, key: &str) -> String {
    vector[key].as_str().expect("text").to_string()
}

#[test]
fn opens_the_shared_vector() {
    let vector = vector();
    let link_box = LinkBox::new(&text(&vector, "secret"), Purpose::Call).expect("key");
    let opened = link_box.open(&text(&vector, "box"), Direction::Request);
    assert_eq!(opened, Some(object(json!({ "hello": 1 }))));
}

#[test]
fn produces_the_shared_vector() {
    let vector = vector();
    assert_eq!(text(&vector, "nonceHex"), "01".repeat(12));
    let sealed = LinkBox::new(&text(&vector, "secret"), Purpose::Call)
        .expect("key")
        .seal_with(
            text(&vector, "plaintext").into_bytes(),
            Direction::Request,
            [1; 12],
        );
    assert_eq!(sealed, Ok(text(&vector, "box")));
}

#[test]
fn opens_only_with_the_same_secret_purpose_and_direction() {
    let message = object(json!({ "tool": "hello" }));
    let sealed = LinkBox::new("one", Purpose::Call)
        .and_then(|link_box| link_box.seal(&message, Direction::Request))
        .expect("sealed");
    let open = |secret: &str, purpose, direction| {
        LinkBox::new(secret, purpose)
            .expect("key")
            .open(&sealed, direction)
    };
    assert_eq!(
        open("one", Purpose::Call, Direction::Request),
        Some(message)
    );
    assert_eq!(open("two", Purpose::Call, Direction::Request), None);
    assert_eq!(open("one", Purpose::Pair, Direction::Request), None);
    assert_eq!(open("one", Purpose::Call, Direction::Reply), None);
}

#[test]
fn refuses_a_box_that_was_changed_or_cut() {
    let link_box = LinkBox::new("one", Purpose::Call).expect("key");
    let sealed = link_box
        .seal(&object(json!({ "a": 1 })), Direction::Request)
        .expect("sealed");
    let mut changed = sealed.clone().into_bytes();
    changed[20] = if changed[20] == b'A' { b'B' } else { b'A' };
    let changed = String::from_utf8(changed).expect("text");
    for broken in [changed.as_str(), &sealed[..12], "", "not base64!"] {
        assert_eq!(link_box.open(broken, Direction::Request), None);
    }
}
