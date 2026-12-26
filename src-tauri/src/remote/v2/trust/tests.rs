use std::sync::Arc;

use super::*;

/// A keychain in memory. `broken` refuses writes like a locked one; `unreachable` answers nothing,
/// like a Secret Service that is not running.
#[derive(Default)]
struct MemoryVault {
    secrets: Mutex<HashMap<String, String>>,
    broken: bool,
    unreachable: bool,
}

impl MemoryVault {
    fn holds(&self, account: &str) -> bool {
        self.secrets.lock().unwrap().contains_key(account)
    }

    fn accounts(&self) -> Vec<String> {
        let mut accounts: Vec<String> = self.secrets.lock().unwrap().keys().cloned().collect();
        accounts.sort();
        accounts
    }
}

impl Vault for Arc<MemoryVault> {
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        if self.unreachable {
            return Err("no keychain answers".into());
        }
        Ok(self
            .secrets
            .lock()
            .unwrap()
            .get(account)
            .cloned()
            .map(Zeroizing::new))
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        if self.broken || self.unreachable {
            return Err("locked".into());
        }
        self.secrets
            .lock()
            .unwrap()
            .insert(account.into(), secret.into());
        Ok(())
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        if self.unreachable {
            return Err("no keychain answers".into());
        }
        self.secrets.lock().unwrap().remove(account);
        Ok(())
    }
}

fn folder() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-v2-trust-{}", nanoid::nanoid!(8)));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn phone() -> TrustedDevice {
    let keys = StaticKeypair::generate();
    TrustedDevice {
        id: keys.public().device_id(),
        public_key: *keys.public(),
        name: "Pixel".into(),
        os: Os::Android,
        model: None,
        paired_at: 1,
        last_seen_at: 1,
        seal_key: SealKey::generate(),
    }
}

fn file_text(dir: &Path) -> String {
    fs::read_to_string(dir.join(DEVICES_FILE)).unwrap()
}

fn store(dir: &Path, vault: &Arc<MemoryVault>) -> DesktopTrustStore {
    DesktopTrustStore::with_vault(dir, Some(Box::new(Arc::clone(vault)))).unwrap()
}

/// Makes every save fail until the returned path is removed: a folder sits where the temporary
/// file goes.
fn block_saves(dir: &Path) -> PathBuf {
    let blocker = dir.join(DEVICES_FILE).with_extension("json.tmp");
    fs::create_dir_all(&blocker).unwrap();
    blocker
}

#[test]
fn keys_go_to_the_keychain_and_only_metadata_to_the_file() {
    let dir = folder();
    let vault = Arc::new(MemoryVault::default());
    let first = store(&dir, &vault);
    let identity = StaticKeypair::generate();
    first.save_identity(&identity).unwrap();
    let device = phone();
    first.insert(device.clone()).unwrap();
    let text = file_text(&dir);
    assert!(!text.contains(&to_hex(identity.secret())));
    assert!(!text.contains(&to_hex(device.seal_key.as_bytes())));
    assert!(text.contains("Pixel"));

    let reopened = store(&dir, &vault);
    let loaded = reopened.load_identity().unwrap().unwrap();
    assert_eq!(loaded.public(), identity.public());
    assert_eq!(reopened.devices().unwrap(), vec![device.clone()]);
    assert!(reopened.remove(&device.id).unwrap());
    assert_eq!(vault.accounts(), [IDENTITY_ACCOUNT]);
    assert!(!reopened.remove(&device.id).unwrap());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn without_a_working_keychain_the_keys_stay_in_an_owner_only_file() {
    let dir = folder();
    let vault = Arc::new(MemoryVault {
        broken: true,
        ..MemoryVault::default()
    });
    let first = store(&dir, &vault);
    let identity = StaticKeypair::generate();
    first.save_identity(&identity).unwrap();
    let device = phone();
    first.insert(device.clone()).unwrap();
    assert!(file_text(&dir).contains(&to_hex(device.seal_key.as_bytes())));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(dir.join(DEVICES_FILE))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    let reopened = DesktopTrustStore::with_vault(&dir, None).unwrap();
    assert_eq!(
        reopened.load_identity().unwrap().unwrap().public(),
        identity.public()
    );
    assert_eq!(reopened.devices().unwrap(), vec![device]);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn keys_kept_in_the_file_move_to_the_keychain_once_one_works() {
    let dir = folder();
    let identity = StaticKeypair::generate();
    let device = phone();
    {
        let first = DesktopTrustStore::with_vault(&dir, None).unwrap();
        first.save_identity(&identity).unwrap();
        first.insert(device.clone()).unwrap();
    }
    let seal = to_hex(device.seal_key.as_bytes());
    assert!(file_text(&dir).contains(&seal));

    let vault = Arc::new(MemoryVault::default());
    let moved = store(&dir, &vault);
    let text = file_text(&dir);
    assert!(!text.contains(&seal));
    assert!(!text.contains(&to_hex(identity.secret())));
    assert!(text.contains("Pixel"));
    assert!(vault.holds(IDENTITY_ACCOUNT));
    assert!(vault.holds(&seal_account(&device.id.to_hex())));
    assert_eq!(
        moved.load_identity().unwrap().unwrap().public(),
        identity.public()
    );
    assert_eq!(moved.devices().unwrap(), vec![device.clone()]);

    let reopened = store(&dir, &vault);
    assert_eq!(reopened.devices().unwrap(), vec![device]);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_change_whose_save_failed_is_not_kept() {
    let dir = folder();
    let vault = Arc::new(MemoryVault::default());
    let trust = store(&dir, &vault);
    let device = phone();
    trust.insert(device.clone()).unwrap();
    let blocker = block_saves(&dir);

    trust.touch(&device.id, 99).expect_err("the save fails");
    assert_eq!(trust.devices().unwrap()[0].last_seen_at, 1);
    // A removal that could not be saved leaves the phone listed, so the host's retry finds it.
    trust.remove(&device.id).expect_err("the save fails");
    assert_eq!(trust.devices().unwrap(), vec![device.clone()]);
    assert!(trust.holds(&device.id));
    // Its key already left the keychain: after a restart it would not be paired.
    let restarted = store(&dir, &vault);
    assert!(restarted.devices().unwrap().is_empty());

    fs::remove_dir_all(&blocker).unwrap();
    assert!(trust.remove(&device.id).unwrap());
    assert!(trust.devices().unwrap().is_empty());
    assert!(!trust.holds(&device.id));
    assert!(!file_text(&dir).contains(&device.id.to_hex()));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_pairing_whose_save_failed_leaves_the_keychain_as_it_was() {
    let dir = folder();
    let vault = Arc::new(MemoryVault::default());
    let trust = store(&dir, &vault);
    let device = phone();
    trust.insert(device.clone()).unwrap();
    let account = seal_account(&device.id.to_hex());
    let held = vault.secrets.lock().unwrap().get(&account).cloned();
    let blocker = block_saves(&dir);

    let again = TrustedDevice {
        seal_key: SealKey::generate(),
        ..device.clone()
    };
    trust.insert(again).expect_err("the save fails");
    assert_eq!(vault.secrets.lock().unwrap().get(&account).cloned(), held);
    assert_eq!(trust.devices().unwrap(), vec![device]);

    let other = phone();
    trust.insert(other.clone()).expect_err("the save fails");
    assert!(!vault.holds(&seal_account(&other.id.to_hex())));
    fs::remove_dir_all(&blocker).unwrap();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_unreachable_keychain_stops_the_start_only_when_phones_depend_on_it() {
    let dir = folder();
    let unreachable = Arc::new(MemoryVault {
        unreachable: true,
        ..MemoryVault::default()
    });
    let fresh = store(&dir, &unreachable);
    assert!(fresh.load_identity().unwrap().is_none());
    let identity = StaticKeypair::generate();
    fresh.save_identity(&identity).unwrap();
    assert!(file_text(&dir).contains(&to_hex(identity.secret())));

    let other = folder();
    let working = Arc::new(MemoryVault::default());
    {
        let paired = store(&other, &working);
        paired.save_identity(&StaticKeypair::generate()).unwrap();
        paired.insert(phone()).unwrap();
    }
    let locked = store(&other, &unreachable);
    assert!(locked.load_identity().is_err());
    assert!(locked.devices().is_err());
    let _ = fs::remove_dir_all(&dir);
    let _ = fs::remove_dir_all(&other);
}
