//! Whether remote control v2 runs: one flag in `remote-v2/settings.json` under the app's local
//! data folder. It belongs to the computer, like the pairings, not to a profile.

use std::fs;
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub(crate) const SETTINGS_FILE: &str = "settings.json";

#[derive(Serialize, Deserialize, Default, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Settings {
    pub(crate) enabled: bool,
}

pub(crate) fn load(dir: &Path) -> Settings {
    fs::read(dir.join(SETTINGS_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Written to a temporary file and renamed over the old one.
pub(crate) fn save(dir: &Path, settings: Settings) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?;
    let temporary = dir.join(format!("{SETTINGS_FILE}.tmp"));
    let mut file = fs::File::create(&temporary).map_err(|error| error.to_string())?;
    file.write_all(&bytes).map_err(|error| error.to_string())?;
    file.sync_all().map_err(|error| error.to_string())?;
    drop(file);
    fs::rename(&temporary, dir.join(SETTINGS_FILE)).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_flag_survives_a_restart_and_defaults_to_off() {
        let dir = std::env::temp_dir().join(format!("alethe-v2-settings-{}", nanoid::nanoid!(8)));
        assert!(!load(&dir).enabled);
        save(&dir, Settings { enabled: true }).unwrap();
        assert!(load(&dir).enabled);
        let _ = fs::remove_dir_all(&dir);
    }
}
