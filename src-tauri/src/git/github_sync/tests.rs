use super::*;
use crate::system::secure_store::SecureStoreError;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Default)]
struct FakeStore {
    values: Mutex<HashMap<String, String>>,
    fail_set: bool,
}

impl FakeStore {
    fn key(profile_id: &str, kind: SecretKind) -> String {
        let suffix = match kind {
            SecretKind::GithubSyncToken => "github",
            _ => "other",
        };
        format!("{profile_id}:{suffix}")
    }

    fn with_token(profile_id: &str, token: &str) -> Self {
        let mut values = HashMap::new();
        values.insert(
            Self::key(profile_id, SecretKind::GithubSyncToken),
            token.to_string(),
        );
        Self {
            values: Mutex::new(values),
            fail_set: false,
        }
    }
}

impl SecretStore for FakeStore {
    fn get(&self, profile_id: &str, kind: SecretKind) -> Result<Option<String>, SecureStoreError> {
        Ok(self
            .values
            .lock()
            .unwrap()
            .get(&Self::key(profile_id, kind))
            .cloned())
    }

    fn set(&self, profile_id: &str, kind: SecretKind, value: &str) -> Result<(), SecureStoreError> {
        if self.fail_set {
            return Err(SecureStoreError::Unavailable("write"));
        }
        self.values
            .lock()
            .unwrap()
            .insert(Self::key(profile_id, kind), value.to_string());
        Ok(())
    }

    fn delete(&self, profile_id: &str, kind: SecretKind) -> Result<(), SecureStoreError> {
        self.values
            .lock()
            .unwrap()
            .remove(&Self::key(profile_id, kind));
        Ok(())
    }
}

fn temp_config(label: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let directory = std::env::temp_dir().join(format!(
        "alethe-github-sync-{label}-{}-{suffix}",
        std::process::id()
    ));
    fs::create_dir_all(&directory).unwrap();
    directory.join("github_sync.json")
}

#[test]
fn migrates_plaintext_token_only_after_keyring_verification() {
    let path = temp_config("migrate");
    let legacy_token = "legacy-secret-value";
    fs::write(
        &path,
        format!(
            r#"{{"token":"{legacy_token}","login":"octocat","gist_id":"gist-1","last_push_ms":7}}"#
        ),
    )
    .unwrap();
    let store = FakeStore::default();

    let (config, token) = load_config_from(&path, "profile-a", &store).unwrap();

    assert_eq!(token.as_deref(), Some(legacy_token));
    assert_eq!(config.login.as_deref(), Some("octocat"));
    assert_eq!(config.gist_id.as_deref(), Some("gist-1"));
    assert_eq!(config.last_push_ms, Some(7));
    let rewritten: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert!(rewritten.get("token").is_none());
    assert!(!fs::read_to_string(&path).unwrap().contains(legacy_token));

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn existing_keyring_token_wins_and_stale_plaintext_is_scrubbed() {
    let path = temp_config("existing");
    fs::write(
        &path,
        r#"{"token":"stale-plaintext","login":"octocat","gist_id":"gist-1"}"#,
    )
    .unwrap();
    let store = FakeStore::with_token("profile-a", "keyring-token");

    let (_, token) = load_config_from(&path, "profile-a", &store).unwrap();

    assert_eq!(token.as_deref(), Some("keyring-token"));
    let rewritten = fs::read_to_string(&path).unwrap();
    assert!(!rewritten.contains("stale-plaintext"));
    assert!(!rewritten.contains("keyring-token"));
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn empty_keyring_entry_does_not_replace_a_legacy_token() {
    let path = temp_config("empty-keyring");
    fs::write(&path, r#"{"token":"legacy-token"}"#).unwrap();
    let store = FakeStore::with_token("profile-a", "");

    let (_, token) = load_config_from(&path, "profile-a", &store).unwrap();

    assert_eq!(token.as_deref(), Some("legacy-token"));
    assert!(!fs::read_to_string(&path).unwrap().contains("legacy-token"));
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn failed_keyring_migration_preserves_the_legacy_file() {
    let path = temp_config("failure");
    let original = r#"{"token":"only-copy","login":"octocat"}"#;
    fs::write(&path, original).unwrap();
    let store = FakeStore {
        values: Mutex::new(HashMap::new()),
        fail_set: true,
    };

    let error = load_config_from(&path, "profile-a", &store).unwrap_err();

    assert!(error.starts_with("secure_store_unavailable:"));
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn migration_is_profile_scoped_and_idempotent() {
    let path = temp_config("idempotent");
    fs::write(&path, r#"{"token":"profile-a-token"}"#).unwrap();
    let store = FakeStore::default();

    let (_, first) = load_config_from(&path, "profile-a", &store).unwrap();
    let (_, second) = load_config_from(&path, "profile-a", &store).unwrap();
    let (_, other) = load_config_from(&path, "profile-b", &store).unwrap();

    assert_eq!(first, second);
    assert_eq!(first.as_deref(), Some("profile-a-token"));
    assert!(other.is_none());
    let _ = fs::remove_dir_all(path.parent().unwrap());
}
