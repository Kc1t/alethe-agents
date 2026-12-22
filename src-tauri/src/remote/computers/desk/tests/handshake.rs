use serde_json::Value;

use super::super::handshake::{transcript, Agreed, OwnKey, Side, Value32};
use super::super::incoming::side;
use super::super::messages::{encode, picked, Caller};

/// Made by an independent implementation; the macOS app must agree on every byte.
fn vector() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../tests/fixtures/link-request-vector.json"
    ))
    .expect("vector")
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().expect("text")
}

fn hex(value: &Value32) -> String {
    value.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).expect("hex"))
        .collect()
}

#[test]
fn agrees_with_the_shared_vector() {
    let vector = vector();
    let caller = |which: &str| -> Caller {
        serde_json::from_value(vector[which]["computer"].clone()).expect("computer")
    };
    let values = |which: &str| {
        picked(text(&vector[which], "key"), text(&vector[which], "nonce")).expect("values")
    };
    let (asking, answering) = (caller("asks"), caller("answers"));
    let asks = side(&asking, values("asks"));
    let answers = side(&answering, values("answers"));
    assert_eq!(
        encode(&values("asks").commitment()),
        text(&vector, "commitment")
    );
    assert_eq!(
        hex(&transcript(&asks, &answers)),
        text(&vector, "transcriptHex")
    );
    let shared = unhex(text(&vector, "sharedHex"));
    let agreed = Agreed::from_shared(&shared, &asks, &answers).expect("agreed");
    assert_eq!(agreed.code, text(&vector, "code"));
    assert_eq!(agreed.secret, text(&vector, "secret"));
}

fn named<'a>(name: &'a str, key: &OwnKey) -> Side<'a> {
    Side {
        machine_id: name,
        name,
        platform: "linux",
        picked: key.picked,
    }
}

#[test]
fn both_sides_reach_the_same_number_and_secret() {
    let (one, two) = (OwnKey::new().expect("key"), OwnKey::new().expect("key"));
    let (asks, answers) = (named("one", &one), named("two", &two));
    let (first, second) = (one.picked.key, two.picked.key);
    let here = one.agree(second, &asks, &answers).expect("agreed");
    let there = two.agree(first, &asks, &answers).expect("agreed");
    assert_eq!((&here.code, &here.secret), (&there.code, &there.secret));
    assert_eq!(here.code.len(), 6);
    assert_eq!(here.secret.len(), super::super::super::SECRET_LENGTH);
}

#[test]
fn someone_in_between_makes_the_numbers_differ() {
    // Whoever sits in between has to use keys of its own towards each side.
    let keys: Vec<OwnKey> = (0..4).map(|_| OwnKey::new().expect("key")).collect();
    let [one, two, to_one, to_two] = <[OwnKey; 4]>::try_from(keys).ok().expect("four");
    let shown_to_one = Agreed::from_shared(&[1; 32], &named("one", &one), &named("two", &to_one));
    let shown_to_two = Agreed::from_shared(&[1; 32], &named("one", &to_two), &named("two", &two));
    let (first, second) = (shown_to_one.expect("agreed"), shown_to_two.expect("agreed"));
    assert_ne!(first.secret, second.secret);
}

#[test]
fn refuses_a_key_that_would_make_the_secret_known() {
    let (one, two) = (OwnKey::new().expect("key"), OwnKey::new().expect("key"));
    let (asks, answers) = (named("one", &one), named("two", &two));
    assert!(one.agree([0; 32], &asks, &answers).is_none());
}
