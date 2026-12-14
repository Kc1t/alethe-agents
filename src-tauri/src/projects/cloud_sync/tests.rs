use super::*;
use crate::system::secure_store::SecureStoreError;
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Default)]
struct MemoryStore(RefCell<HashMap<String, String>>);

impl SecretStore for MemoryStore {
    fn get(&self, profile_id: &str, kind: SecretKind) -> Result<Option<String>, SecureStoreError> {
        Ok(self
            .0
            .borrow()
            .get(&format!("{profile_id}:{kind:?}"))
            .cloned())
    }
    fn set(&self, profile_id: &str, kind: SecretKind, value: &str) -> Result<(), SecureStoreError> {
        self.0
            .borrow_mut()
            .insert(format!("{profile_id}:{kind:?}"), value.to_string());
        Ok(())
    }
    fn delete(&self, profile_id: &str, kind: SecretKind) -> Result<(), SecureStoreError> {
        self.0
            .borrow_mut()
            .remove(&format!("{profile_id}:{kind:?}"));
        Ok(())
    }
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-cloud-sync-{}", nanoid::nanoid!(8)));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn plaintext_tokens_move_to_the_keyring_and_leave_the_file() {
    let dir = temp_dir();
    fs::write(
        dir.join(CONFIG_FILE),
        r#"{"token":"jwt-123","login":"kc1t","plan":"free","last_push_ms":1}"#,
    )
    .unwrap();
    let store = MemoryStore::default();

    let (cfg, token) = load_session_at(&dir, "default", &store).unwrap();
    assert_eq!(token.as_deref(), Some("jwt-123"));
    assert_eq!(cfg.login.as_deref(), Some("kc1t"));
    assert_eq!(
        store
            .get("default", SecretKind::CloudSyncToken)
            .unwrap()
            .as_deref(),
        Some("jwt-123")
    );
    let rewritten = fs::read_to_string(dir.join(CONFIG_FILE)).unwrap();
    assert!(!rewritten.contains("jwt-123"));
    assert!(rewritten.contains("kc1t"));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_keyring_token_wins_over_a_stale_plaintext_copy() {
    let dir = temp_dir();
    fs::write(dir.join(CONFIG_FILE), r#"{"token":"old"}"#).unwrap();
    let store = MemoryStore::default();
    store.set("p1", SecretKind::CloudSyncToken, "new").unwrap();

    let (_, token) = load_session_at(&dir, "p1", &store).unwrap();
    assert_eq!(token.as_deref(), Some("new"));
    assert!(!fs::read_to_string(dir.join(CONFIG_FILE))
        .unwrap()
        .contains("old"));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_missing_config_means_signed_out() {
    let dir = temp_dir();
    let (cfg, token) = load_session_at(&dir, "default", &MemoryStore::default()).unwrap();
    assert!(token.is_none());
    assert!(cfg.login.is_none());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_machine_id_is_created_once_and_reused() {
    let dir = temp_dir();
    let first = load_or_create_machine_id(&dir).unwrap();
    assert!(!first.is_empty());
    assert_eq!(load_or_create_machine_id(&dir).unwrap(), first);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn each_extra_profile_is_its_own_machine() {
    let profile = |id: &str, name: &str| ProfileMeta {
        id: id.to_string(),
        name: name.to_string(),
        created_at_ms: 0,
        last_used_at_ms: 0,
    };
    let default = profile(DEFAULT_PROFILE_ID, "Default");
    let work = profile("work", "Work");
    assert_eq!(
        machine_for_profile("abc", "DESKTOP", Some(&default)),
        CloudMachine {
            id: "abc".into(),
            name: "DESKTOP".into()
        }
    );
    assert_eq!(
        machine_for_profile("abc", "DESKTOP", Some(&work)),
        CloudMachine {
            id: "abc:work".into(),
            name: "DESKTOP · Work".into()
        }
    );
}

#[test]
fn only_known_scopes_reach_the_url() {
    assert!(validate_scope("settings").is_ok());
    assert!(validate_scope("vault").is_ok());
    assert_eq!(validate_scope("../account").unwrap_err(), "unknown_scope");
}

#[test]
fn server_errors_map_to_stable_codes() {
    assert_eq!(error_code(401, None), "session_expired");
    assert_eq!(error_code(402, Some("plan_required")), "plan_required");
    assert_eq!(error_code(402, Some("profile_limit")), "profile_limit");
    assert_eq!(error_code(413, None), "payload_too_large");
    assert_eq!(error_code(429, Some("rate_limited")), "rate_limited");
    assert_eq!(
        error_code(500, Some("internal_error")),
        "server_error:internal_error"
    );
    assert_eq!(error_code(502, None), "server returned 502");
}

#[test]
fn debug_builds_talk_to_the_local_worker() {
    if option_env!("ALETHE_SYNC_SERVER_URL").is_none() {
        assert_eq!(compiled_server_url(), DEV_SERVER_URL);
    }
}
