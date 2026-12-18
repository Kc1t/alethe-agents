use super::*;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Default)]
struct MockStore {
    values: Mutex<HashMap<(String, SecretKind), String>>,
    fail_set: Mutex<Option<SecretKind>>,
    fail_delete: Mutex<Option<SecretKind>>,
}

impl MockStore {
    fn put(&self, profile_id: &str, kind: SecretKind, value: &str) {
        self.values
            .lock()
            .expect("values")
            .insert((profile_id.to_string(), kind), value.to_string());
    }

    fn value(&self, profile_id: &str, kind: SecretKind) -> Option<String> {
        self.values
            .lock()
            .expect("values")
            .get(&(profile_id.to_string(), kind))
            .cloned()
    }

    fn fail_next_set(&self, kind: SecretKind) {
        *self.fail_set.lock().expect("fail set") = Some(kind);
    }

    fn fail_next_delete(&self, kind: SecretKind) {
        *self.fail_delete.lock().expect("fail delete") = Some(kind);
    }
}

impl SecretStore for MockStore {
    fn get(
        &self,
        profile_id: &str,
        kind: SecretKind,
    ) -> Result<Option<String>, crate::system::secure_store::SecureStoreError> {
        Ok(self.value(profile_id, kind))
    }

    fn set(
        &self,
        profile_id: &str,
        kind: SecretKind,
        value: &str,
    ) -> Result<(), crate::system::secure_store::SecureStoreError> {
        let mut fail_set = self.fail_set.lock().expect("fail set");
        if *fail_set == Some(kind) {
            *fail_set = None;
            return Err(crate::system::secure_store::SecureStoreError::Unavailable(
                "write",
            ));
        }
        drop(fail_set);
        self.put(profile_id, kind, value);
        Ok(())
    }

    fn delete(
        &self,
        profile_id: &str,
        kind: SecretKind,
    ) -> Result<(), crate::system::secure_store::SecureStoreError> {
        let mut fail_delete = self.fail_delete.lock().expect("fail delete");
        if *fail_delete == Some(kind) {
            *fail_delete = None;
            return Err(crate::system::secure_store::SecureStoreError::Unavailable(
                "delete",
            ));
        }
        drop(fail_delete);
        self.values
            .lock()
            .expect("values")
            .remove(&(profile_id.to_string(), kind));
        Ok(())
    }
}

fn temp_path(label: &str, file_name: &str) -> (PathBuf, PathBuf) {
    let directory = std::env::temp_dir().join(format!(
        "alethe-spotify-{label}-{}-{}",
        std::process::id(),
        nanoid::nanoid!(8)
    ));
    fs::create_dir_all(&directory).expect("temp directory");
    let path = directory.join(file_name);
    (directory, path)
}

#[test]
fn migrates_legacy_tokens_only_after_verified_keyring_writes() {
    let (directory, path) = temp_path("migration", "spotify_tokens.json");
    let legacy =
        r#"{"access_token":"legacy-access","refresh_token":"legacy-refresh","expires_at":42}"#;
    fs::write(&path, legacy).expect("legacy tokens");
    let store = MockStore::default();

    let loaded = load_tokens_from(&path, "profile-a", &store)
        .expect("migration")
        .expect("tokens");
    assert_eq!(loaded.access_token, "legacy-access");
    assert_eq!(loaded.refresh_token, "legacy-refresh");
    assert_eq!(loaded.expires_at, 42);
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyAccessToken),
        Some("legacy-access".to_string())
    );
    let scrubbed = fs::read_to_string(&path).expect("scrubbed metadata");
    assert!(!scrubbed.contains("legacy-access"));
    assert!(!scrubbed.contains("legacy-refresh"));
    assert!(scrubbed.contains("42"));

    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn keyring_failure_preserves_the_legacy_token_file_and_rolls_back() {
    let (directory, path) = temp_path("failure", "spotify_tokens.json");
    let legacy = r#"{"access_token":"only-copy-access","refresh_token":"only-copy-refresh","expires_at":42}"#;
    fs::write(&path, legacy).expect("legacy tokens");
    let store = MockStore::default();
    store.fail_next_set(SecretKind::SpotifyRefreshToken);

    let error = load_tokens_from(&path, "profile-a", &store).expect_err("must fail");
    assert_eq!(error, "secure_store_unavailable: write");
    assert_eq!(fs::read_to_string(&path).expect("legacy file"), legacy);
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyAccessToken),
        None
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyRefreshToken),
        None
    );

    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn existing_secure_tokens_win_over_stale_plaintext() {
    let (directory, path) = temp_path("precedence", "spotify_tokens.json");
    fs::write(
        &path,
        r#"{"access_token":"stale-access","refresh_token":"stale-refresh","expires_at":99}"#,
    )
    .expect("legacy tokens");
    let store = MockStore::default();
    store.put("profile-a", SecretKind::SpotifyAccessToken, "secure-access");
    store.put(
        "profile-a",
        SecretKind::SpotifyRefreshToken,
        "secure-refresh",
    );

    let loaded = load_tokens_from(&path, "profile-a", &store)
        .expect("migration")
        .expect("tokens");
    assert_eq!(loaded.access_token, "secure-access");
    assert_eq!(loaded.refresh_token, "secure-refresh");
    let scrubbed = fs::read_to_string(&path).expect("scrubbed metadata");
    assert!(!scrubbed.contains("stale-access"));
    assert!(!scrubbed.contains("stale-refresh"));

    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn existing_secure_client_secret_wins_and_plaintext_is_scrubbed() {
    let store = MockStore::default();
    store.put(
        "profile-a",
        SecretKind::SpotifyClientSecret,
        "secure-client-secret",
    );
    let legacy = r#"{"preferences":{"spotifyClientId":"public-id","spotifyClientSecret":"stale-client-secret"}}"#;

    let migrated = migrate_client_secret_content(legacy, "profile-a", &store)
        .expect("client secret migration");
    assert!(!migrated.contains("stale-client-secret"));
    assert!(migrated.contains("public-id"));
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyClientSecret),
        Some("secure-client-secret".to_string())
    );
}

#[test]
fn client_secret_keyring_failure_preserves_projects_plaintext() {
    let (directory, path) = temp_path("client-secret-failure", "projects.json");
    let legacy = r#"{"preferences":{"spotifyClientId":"public-id","spotifyClientSecret":"only-copy-client-secret"}}"#;
    fs::write(&path, legacy).expect("legacy projects");
    let store = MockStore::default();
    store.fail_next_set(SecretKind::SpotifyClientSecret);

    let error = migrate_profile_plaintext_files(&directory, "profile-a", &store)
        .expect_err("migration must fail");
    assert_eq!(error, "secure_store_unavailable: write");
    assert_eq!(fs::read_to_string(&path).expect("projects"), legacy);
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyClientSecret),
        None
    );

    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn token_rotation_is_verified_and_rolls_back_on_partial_failure() {
    let (directory, path) = temp_path("rotation", "spotify_tokens.json");
    let store = MockStore::default();
    store.put("profile-a", SecretKind::SpotifyAccessToken, "old-access");
    store.put("profile-a", SecretKind::SpotifyRefreshToken, "old-refresh");
    store.put(
        "profile-a",
        SecretKind::SpotifyClientSecret,
        "old-client-secret",
    );
    let first = StoredTokens {
        access_token: "new-access".to_string(),
        refresh_token: "new-refresh".to_string(),
        expires_at: 100,
    };
    save_tokens_from(
        &path,
        "profile-a",
        &store,
        &first,
        Some("new-client-secret"),
    )
    .expect("rotation");
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyRefreshToken),
        Some("new-refresh".to_string())
    );

    store.fail_next_set(SecretKind::SpotifyRefreshToken);
    let failed = StoredTokens {
        access_token: "failed-access".to_string(),
        refresh_token: "failed-refresh".to_string(),
        expires_at: 200,
    };
    assert!(save_tokens_from(&path, "profile-a", &store, &failed, None).is_err());
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyAccessToken),
        Some("new-access".to_string())
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyRefreshToken),
        Some("new-refresh".to_string())
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyClientSecret),
        Some("new-client-secret".to_string())
    );

    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn refresh_preserves_the_previous_token_when_spotify_omits_a_replacement() {
    assert_eq!(
        rotated_refresh_token("existing-refresh".to_string(), None),
        "existing-refresh"
    );
    assert_eq!(
        rotated_refresh_token("existing-refresh".to_string(), Some(String::new())),
        "existing-refresh"
    );
    assert_eq!(
        rotated_refresh_token(
            "existing-refresh".to_string(),
            Some("rotated-refresh".to_string())
        ),
        "rotated-refresh"
    );
}

#[test]
fn cleanup_deletes_all_spotify_secrets_and_rolls_back_on_failure() {
    let store = MockStore::default();
    for (kind, value) in [
        (SecretKind::SpotifyClientSecret, "client"),
        (SecretKind::SpotifyAccessToken, "access"),
        (SecretKind::SpotifyRefreshToken, "refresh"),
    ] {
        store.put("profile-a", kind, value);
    }
    store.fail_next_delete(SecretKind::SpotifyRefreshToken);
    assert!(delete_spotify_secrets(&store, "profile-a").is_err());
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyClientSecret),
        Some("client".to_string())
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyAccessToken),
        Some("access".to_string())
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyRefreshToken),
        Some("refresh".to_string())
    );

    delete_spotify_secrets(&store, "profile-a").expect("cleanup");
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyClientSecret),
        None
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyAccessToken),
        None
    );
    assert_eq!(
        store.value("profile-a", SecretKind::SpotifyRefreshToken),
        None
    );
}

#[test]
fn parses_recent_track_as_paused_now_playing() {
    let item = serde_json::json!({
        "name": "A Track",
        "artists": [{ "name": "An Artist" }],
        "album": {
            "name": "An Album",
            "images": [{ "url": "https://example.com/large.jpg" }, { "url": "https://example.com/small.jpg" }]
        },
        "duration_ms": 123_000,
        "external_urls": { "spotify": "https://open.spotify.com/track/example" }
    });

    let parsed = parse_track(&item, false, 0).expect("track should parse");
    assert!(!parsed.playing);
    assert_eq!(parsed.track, "A Track");
    assert_eq!(parsed.artist, "An Artist");
    assert_eq!(
        parsed.cover_url.as_deref(),
        Some("https://example.com/small.jpg")
    );
}
