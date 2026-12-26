//! Trust for remote control v2. The computer's identity key and each phone's seal key live in the
//! OS keychain (Windows Credential Manager, the Secret Service on Linux, the login keychain on
//! macOS). What is not secret, the paired phones with their names and last visit, lives in
//! `remote-v2/devices.json`, readable by its owner only. A key is kept in that file only while no
//! keychain takes it (none answers, or this build has none for the OS); once one does, the key
//! moves there and leaves the file.
//!
//! Every change is saved before it is kept: when the save fails the store stays as it was, so the
//! host's retry of a revocation still finds the phone.

#[cfg(test)]
mod tests;
mod vault;

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use alethe_host::{TrustError, TrustStore, TrustedDevice};
use alethe_proto::ids::{from_hex, to_hex, DeviceId};
use alethe_proto::model::Os;
use alethe_proto::noise::{PublicKey, StaticKeypair};
use alethe_proto::seal::SealKey;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use zeroize::Zeroizing;

use vault::Keychain;
pub(crate) use vault::Vault;

const IDENTITY_ACCOUNT: &str = "remote-v2:identity";
const SEAL_ACCOUNT_PREFIX: &str = "remote-v2:seal:";
pub(crate) const DEVICES_FILE: &str = "devices.json";
const FILE_VERSION: u32 = 1;

/// A key in hex, wiped from memory when dropped.
#[derive(Clone)]
struct SecretHex(Zeroizing<String>);

impl SecretHex {
    fn new(bytes: &[u8]) -> SecretHex {
        SecretHex(Zeroizing::new(to_hex(bytes)))
    }

    fn as_str(&self) -> &str {
        &self.0
    }
}

impl Serialize for SecretHex {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for SecretHex {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        String::deserialize(deserializer).map(|text| SecretHex(Zeroizing::new(text)))
    }
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct TrustFile {
    version: u32,
    /// Only while no keychain took it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    identity: Option<SecretHex>,
    #[serde(default)]
    devices: Vec<DeviceRecord>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DeviceRecord {
    id: String,
    public_key: String,
    name: String,
    os: Os,
    #[serde(default)]
    model: Option<String>,
    paired_at: u64,
    last_seen_at: u64,
    /// Only while no keychain took it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    seal_key: Option<SecretHex>,
}

struct Cache {
    file: TrustFile,
    /// Read once, so handshakes do not wait on the keychain.
    identity: Option<StaticKeypair>,
    /// Seal keys the keychain holds, by device id, read once.
    seals: HashMap<String, SealKey>,
}

/// The desktop's [`TrustStore`].
pub(crate) struct DesktopTrustStore {
    path: PathBuf,
    vault: Option<Box<dyn Vault>>,
    cache: Mutex<Cache>,
}

fn corrupt(message: &str) -> TrustError {
    TrustError::Corrupt(message.to_owned())
}

fn vault_failed(error: &str) -> TrustError {
    TrustError::Io(std::io::Error::other(format!(
        "the keychain is unavailable: {error}"
    )))
}

fn decode_key(text: &str) -> Result<Zeroizing<[u8; 32]>, TrustError> {
    let mut key = Zeroizing::new([0u8; 32]);
    from_hex(text.trim(), &mut key[..])
        .then_some(key)
        .ok_or_else(|| corrupt("bad key"))
}

fn seal_account(id: &str) -> String {
    format!("{SEAL_ACCOUNT_PREFIX}{id}")
}

impl DesktopTrustStore {
    /// Opens the store in `dir`, with the OS keychain when it keeps secrets.
    pub(crate) fn open(dir: &Path) -> Result<DesktopTrustStore, TrustError> {
        let vault = Keychain::available().map(|keychain| Box::new(keychain) as Box<dyn Vault>);
        DesktopTrustStore::with_vault(dir, vault)
    }

    /// Opens the store in `dir` with `vault`, and moves the keys the file holds into it.
    pub(crate) fn with_vault(
        dir: &Path,
        vault: Option<Box<dyn Vault>>,
    ) -> Result<DesktopTrustStore, TrustError> {
        let path = dir.join(DEVICES_FILE);
        let file = match fs::read(&path) {
            Ok(bytes) => {
                let bytes = Zeroizing::new(bytes);
                let file: TrustFile =
                    serde_json::from_slice(&bytes).map_err(|error| corrupt(&error.to_string()))?;
                if file.version != FILE_VERSION {
                    return Err(corrupt("unknown version"));
                }
                file
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => TrustFile {
                version: FILE_VERSION,
                ..TrustFile::default()
            },
            Err(error) => return Err(error.into()),
        };
        let store = DesktopTrustStore {
            path,
            vault,
            cache: Mutex::new(Cache {
                file,
                identity: None,
                seals: HashMap::new(),
            }),
        };
        store.move_into_vault();
        Ok(store)
    }

    /// Whether the store still lists `device`. A removal whose save failed leaves it listed.
    pub(crate) fn holds(&self, device: &DeviceId) -> bool {
        let id = device.to_hex();
        self.lock()
            .file
            .devices
            .iter()
            .any(|record| record.id == id)
    }

    fn lock(&self) -> MutexGuard<'_, Cache> {
        self.cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Owner-only, written to a temporary file and renamed over the old one.
    fn save(&self, file: &TrustFile) -> Result<(), TrustError> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let bytes = Zeroizing::new(
            serde_json::to_vec_pretty(file).map_err(|error| corrupt(&error.to_string()))?,
        );
        let temporary = self.path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut handle = options.open(&temporary)?;
        handle.write_all(&bytes)?;
        handle.sync_all()?;
        drop(handle);
        fs::rename(&temporary, &self.path)?;
        Ok(())
    }

    /// Applies `change` to a copy of the file, saves the copy, and keeps it only once it is on
    /// disk.
    fn update<T>(
        &self,
        cache: &mut Cache,
        change: impl FnOnce(&mut TrustFile) -> T,
    ) -> Result<T, TrustError> {
        let mut next = cache.file.clone();
        let result = change(&mut next);
        self.save(&next)?;
        cache.file = next;
        Ok(result)
    }

    /// Puts a secret in the keychain and reads it back. False: it stays in the file instead.
    fn keep_in_vault(&self, account: &str, secret: &str) -> bool {
        let Some(vault) = &self.vault else {
            return false;
        };
        if let Err(error) = vault.set(account, secret) {
            eprintln!("[remote-v2] keychain write failed, keeping the key in the owner-only file: {error}");
            return false;
        }
        matches!(vault.get(account), Ok(Some(read)) if read.as_str() == secret)
    }

    /// Moves the keys the file holds into the keychain: each is written and read back, and leaves
    /// the file only once the file is saved without it. A key the keychain refuses stays.
    fn move_into_vault(&self) {
        if self.vault.is_none() {
            return;
        }
        let mut cache = self.lock();
        let identity = cache
            .file
            .identity
            .clone()
            .filter(|secret| self.keep_in_vault(IDENTITY_ACCOUNT, secret.as_str()));
        let seals: Vec<(String, SecretHex)> = cache
            .file
            .devices
            .iter()
            .filter_map(|record| Some((record.id.clone(), record.seal_key.clone()?)))
            .filter(|(id, seal)| self.keep_in_vault(&seal_account(id), seal.as_str()))
            .collect();
        if identity.is_none() && seals.is_empty() {
            return;
        }
        let moved = self.update(&mut cache, |file| {
            if identity.is_some() {
                file.identity = None;
            }
            for record in &mut file.devices {
                if seals.iter().any(|(id, _)| *id == record.id) {
                    record.seal_key = None;
                }
            }
        });
        if let Err(error) = moved {
            eprintln!(
                "[remote-v2] the keys are in the keychain, but the file still holds them: {error}"
            );
            return;
        }
        if let Some(Ok(secret)) = identity.map(|secret| decode_key(secret.as_str())) {
            cache.identity = Some(StaticKeypair::from_secret_ref(&secret));
        }
        for (id, seal) in seals {
            if let Ok(key) = decode_key(seal.as_str()) {
                cache.seals.insert(id, SealKey::from_bytes(*key));
            }
        }
    }

    fn seal_of(
        &self,
        cache: &mut Cache,
        record: &DeviceRecord,
    ) -> Result<Option<SealKey>, TrustError> {
        if let Some(secret) = &record.seal_key {
            return decode_key(secret.as_str()).map(|key| Some(SealKey::from_bytes(*key)));
        }
        if let Some(key) = cache.seals.get(&record.id) {
            return Ok(Some(key.clone()));
        }
        let Some(vault) = &self.vault else {
            return Ok(None);
        };
        let account = seal_account(&record.id);
        let Some(text) = vault.get(&account).map_err(|error| vault_failed(&error))? else {
            return Ok(None);
        };
        let key = SealKey::from_bytes(*decode_key(&text)?);
        cache.seals.insert(record.id.clone(), key.clone());
        Ok(Some(key))
    }

    fn to_device(
        &self,
        cache: &mut Cache,
        record: &DeviceRecord,
    ) -> Result<Option<TrustedDevice>, TrustError> {
        let public_key = PublicKey(*decode_key(&record.public_key)?);
        let id = DeviceId::from_hex(&record.id).ok_or_else(|| corrupt("bad device id"))?;
        if id != public_key.device_id() {
            return Err(corrupt("device id does not match its key"));
        }
        // A phone whose seal key is gone from the keychain is no longer paired.
        let Some(seal_key) = self.seal_of(cache, record)? else {
            return Ok(None);
        };
        Ok(Some(TrustedDevice {
            id,
            public_key,
            name: record.name.clone(),
            os: record.os.clone(),
            model: record.model.clone(),
            paired_at: record.paired_at,
            last_seen_at: record.last_seen_at,
            seal_key,
        }))
    }

    /// Puts back what the keychain held under `account` before a change whose save failed.
    fn restore_vault(&self, account: &str, previous: Option<&SealKey>) {
        let Some(vault) = &self.vault else {
            return;
        };
        let restored = match previous {
            Some(key) => vault.set(account, SecretHex::new(key.as_bytes()).as_str()),
            None => vault.delete(account),
        };
        if let Err(error) = restored {
            eprintln!("[remote-v2] could not undo a keychain change: {error}");
        }
    }
}

impl TrustStore for DesktopTrustStore {
    fn load_identity(&self) -> Result<Option<StaticKeypair>, TrustError> {
        let mut cache = self.lock();
        if let Some(identity) = &cache.identity {
            return Ok(Some(identity.clone()));
        }
        let secret = match (&cache.file.identity, &self.vault) {
            (Some(secret), _) => decode_key(secret.as_str())?,
            (None, Some(vault)) => match vault.get(IDENTITY_ACCOUNT) {
                Ok(Some(text)) => decode_key(&text)?,
                Ok(None) => return Ok(None),
                // No phone depends on a key that cannot be read, so a new one does no harm. With
                // paired phones a new key would orphan them all: refuse to start instead.
                Err(error) if cache.file.devices.is_empty() => {
                    eprintln!("[remote-v2] the keychain does not answer ({error}), so a new identity is made");
                    return Ok(None);
                }
                Err(error) => return Err(vault_failed(&error)),
            },
            (None, None) => return Ok(None),
        };
        let identity = StaticKeypair::from_secret_ref(&secret);
        cache.identity = Some(identity.clone());
        Ok(Some(identity))
    }

    fn save_identity(&self, keys: &StaticKeypair) -> Result<(), TrustError> {
        let secret = SecretHex::new(keys.secret());
        let in_vault = self.keep_in_vault(IDENTITY_ACCOUNT, secret.as_str());
        let mut cache = self.lock();
        self.update(&mut cache, |file| {
            file.identity = (!in_vault).then_some(secret)
        })?;
        cache.identity = Some(keys.clone());
        Ok(())
    }

    fn devices(&self) -> Result<Vec<TrustedDevice>, TrustError> {
        let mut cache = self.lock();
        let records = cache.file.devices.clone();
        let mut devices = Vec::with_capacity(records.len());
        for record in &records {
            if let Some(device) = self.to_device(&mut cache, record)? {
                devices.push(device);
            }
        }
        Ok(devices)
    }

    fn insert(&self, device: TrustedDevice) -> Result<(), TrustError> {
        let id = device.id.to_hex();
        let account = seal_account(&id);
        let mut cache = self.lock();
        // A phone paired again: the key the keychain held for it, to put back if the save fails.
        let held = cache
            .file
            .devices
            .iter()
            .find(|record| record.id == id && record.seal_key.is_none())
            .cloned();
        let previous = held.and_then(|record| self.seal_of(&mut cache, &record).ok().flatten());
        let seal = SecretHex::new(device.seal_key.as_bytes());
        let in_vault = self.keep_in_vault(&account, seal.as_str());
        let record = DeviceRecord {
            id: id.clone(),
            public_key: to_hex(&device.public_key.0),
            name: device.name.clone(),
            os: device.os.clone(),
            model: device.model.clone(),
            paired_at: device.paired_at,
            last_seen_at: device.last_seen_at,
            seal_key: (!in_vault).then_some(seal),
        };
        let saved = self.update(&mut cache, |file| {
            file.devices.retain(|record| record.id != id);
            file.devices.push(record);
        });
        if let Err(error) = saved {
            if in_vault {
                self.restore_vault(&account, previous.as_ref());
            }
            return Err(error);
        }
        if in_vault {
            cache.seals.insert(id, device.seal_key);
        } else {
            cache.seals.remove(&id);
        }
        Ok(())
    }

    fn remove(&self, id: &DeviceId) -> Result<bool, TrustError> {
        let id = id.to_hex();
        let mut cache = self.lock();
        let Some(record) = cache.file.devices.iter().find(|record| record.id == id) else {
            return Ok(false);
        };
        // The keychain's copy goes first: a phone without its seal key is not paired, so the
        // revocation holds across a restart even while the file cannot be saved.
        if record.seal_key.is_none() {
            if let Some(vault) = &self.vault {
                if let Err(error) = vault.delete(&seal_account(&id)) {
                    eprintln!("[remote-v2] could not delete a removed phone's key from the keychain: {error}");
                }
            }
        }
        self.update(&mut cache, |file| {
            file.devices.retain(|record| record.id != id)
        })?;
        cache.seals.remove(&id);
        Ok(true)
    }

    fn touch(&self, id: &DeviceId, at: u64) -> Result<(), TrustError> {
        let id = id.to_hex();
        let mut cache = self.lock();
        if !cache.file.devices.iter().any(|record| record.id == id) {
            return Ok(());
        }
        self.update(&mut cache, |file| {
            if let Some(record) = file.devices.iter_mut().find(|record| record.id == id) {
                record.last_seen_at = at;
            }
        })
    }
}
