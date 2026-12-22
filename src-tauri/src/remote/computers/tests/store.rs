use std::fs;

use super::super::store::{clean_name, own_name, ComputerStore, MAX_COMPUTERS};
use super::super::LinkErrorKind;
use super::*;

#[test]
fn keeps_the_links_and_this_computers_id_in_the_agreed_shape() {
    let here = Computer::new("Desk");
    let link = link_to(&here, "link", "other");
    here.linked
        .store
        .move_to("link", "http://127.0.0.1:9340")
        .expect("moved");
    let path = here.folder.join("computers.json");
    let file: Value = serde_json::from_slice(&fs::read(&path).expect("file")).expect("json");
    assert_eq!(
        file,
        json!({
            "machineId": here.linked.store.machine_id(),
            "computers": [{
                "id": "link", "name": "Name of other", "platform": "macos",
                "url": "http://127.0.0.1:9340", "secret": "secret-of-link",
                "linkedAt": link.linked_at, "machineId": "other"
            }]
        })
    );
    assert!(link.linked_at.ends_with('Z') && !link.linked_at.contains('.'));

    let again = ComputerStore::default();
    again.open(&path).expect("open");
    assert_eq!(again.machine_id(), here.linked.store.machine_id());
    assert_eq!(again.machine_id().len(), 32);
    assert_eq!(again.computers()[0].secret, "secret-of-link");
}

#[cfg(unix)]
#[test]
fn only_this_user_can_read_the_file() {
    use std::os::unix::fs::PermissionsExt;
    let here = Computer::new("Desk");
    link_to(&here, "one", "first");
    link_to(&here, "two", "second");
    let mode = fs::metadata(here.folder.join("computers.json"))
        .expect("file")
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
    assert!(!here.folder.join("computers.json.new").exists());
}

#[test]
fn a_link_without_an_address_is_read() {
    let here = Computer::new("Desk");
    let path = here.folder.join("written-elsewhere.json");
    fs::create_dir_all(&here.folder).expect("folder");
    let written = r#"{"machineId":"m","computers":[{"id":"l","name":"Mac","platform":"macos",
        "secret":"s","linkedAt":"2026-01-02T03:04:05Z","machineId":"o"}]}"#;
    fs::write(&path, written).expect("write");
    here.linked.store.open(&path).expect("open");
    assert_eq!(here.linked.store.computers()[0].url, None);
}

#[test]
fn a_broken_file_is_set_aside_and_another_profile_is_another_file() {
    let here = Computer::new("Desk");
    link_to(&here, "link", "other");
    let path = here.folder.join("second.json");
    fs::write(&path, "{ not json").expect("write");
    here.linked.store.open(&path).expect("open");
    assert!(!here.linked.has_any());
    assert!(here.folder.join("second.json.unreadable").exists());
    here.linked
        .store
        .open(&here.folder.join("computers.json"))
        .expect("open");
    assert!(here.linked.has_any());
}

#[test]
fn takes_eight_computers_and_finds_one_by_id_or_name() {
    let here = Computer::new("Desk");
    for index in 0..MAX_COMPUTERS {
        link_to(&here, &format!("l{index}"), &format!("m{index}"));
    }
    let mut ninth = here.linked.store.computers()[0].clone();
    ninth.machine_id = "ninth".to_string();
    let error = here.linked.store.add(ninth).expect_err("limit");
    assert_eq!(error.kind, LinkErrorKind::LimitReached);
    let found = |reference: &str| here.linked.store.find(reference).map(|link| link.id);
    assert_eq!(found("l2").as_deref(), Some("l2"));
    assert_eq!(found(" NAME OF m3 ").as_deref(), Some("l3"));
    assert_eq!(found("nobody"), None);
}

#[test]
fn a_name_is_short_printable_and_never_empty() {
    assert_eq!(clean_name("  My\u{7} PC\n"), "My PC");
    assert_eq!(clean_name(&"x".repeat(90)).len(), 48);
    assert_eq!(clean_name(" \n"), "Computer");
}

#[test]
fn another_profile_starts_with_linked_computers_off() {
    let here = Computer::new("Desk");
    here.linked
        .open(&here.folder.join("computers.json"))
        .expect("the same profile");
    assert!(here.linked.is_active());
    here.linked
        .open(&here.folder.join("other.json"))
        .expect("another profile");
    assert!(!here.linked.is_active());
}

#[test]
fn a_computer_without_a_name_is_called_by_its_system() {
    let named = |host: &str| own_name(Some(host.into()), Some("Fedora Linux".into()));
    assert_eq!(named("tower"), "tower");
    for host in ["192.0.2.7", "localhost", "localhost.localdomain"] {
        assert_eq!(named(host), "Fedora Linux", "{host}");
    }
    assert_eq!(own_name(None, None), "Computer");
}
