//! Where the keys of remote control v2 go when a keychain takes them: the OS keychain, through the
//! `keyring` crate the app already uses for its tokens (Windows Credential Manager, the Secret
//! Service on Linux, the login keychain on macOS).

use zeroize::Zeroizing;

const SERVICE: &str = "com.kc1t.alethe";

/// A keychain: one secret per account name.
pub(crate) trait Vault: Send + Sync {
    /// `Ok(None)` when it holds nothing under `account`.
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn set(&self, account: &str, secret: &str) -> Result<(), String>;
    /// Deleting what is not there is no error.
    fn delete(&self, account: &str) -> Result<(), String>;
}

/// The OS keychain.
pub(super) struct Keychain;

impl Keychain {
    /// Only a keychain that keeps entries across restarts: the fallback backend `keyring` picks
    /// when this build has none for the OS keeps them in memory, and keys kept there would be lost.
    pub(super) fn available() -> Option<Keychain> {
        let persistence = keyring::default::default_credential_builder().persistence();
        matches!(
            persistence,
            keyring::credential::CredentialPersistence::UntilDelete
        )
        .then_some(Keychain)
    }

    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, account).map_err(|error| error.to_string())
    }
}

impl Vault for Keychain {
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        match Keychain::entry(account)?.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        Keychain::entry(account)?
            .set_password(secret)
            .map_err(|error| error.to_string())
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        match Keychain::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}
