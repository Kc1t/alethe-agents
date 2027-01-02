use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{orca_document, read_json};

const ORCA_DEFAULT_FONTS: [&str; 3] = ["Cascadia Mono", "DejaVu Sans Mono", "SF Mono"];
const ORCA_PLATFORM: &str = if cfg!(target_os = "windows") {
    "win32"
} else if cfg!(target_os = "macos") {
    "darwin"
} else {
    "linux"
};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    System,
    Dark,
    Light,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub appearance: Option<Appearance>,
    pub terminal_theme: Option<String>,
    pub terminal_font: Option<String>,
    pub default_agent: Option<String>,
    pub custom_shortcuts: usize,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct OrcaSettings {
    theme: Value,
    terminal_theme_dark: Value,
    terminal_theme_light: Value,
    terminal_use_separate_light_theme: Value,
    terminal_font_family: Value,
    default_tui_agent: Value,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct OrcaKeybindings {
    keybindings: BTreeMap<String, Value>,
    platforms: BTreeMap<String, BTreeMap<String, Value>>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct T3Settings {
    default_appearance: Value,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct T3ClientSettings {
    font_family_terminal: Value,
}

fn text(value: &Value) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn appearance_of(value: Value) -> Option<Appearance> {
    serde_json::from_value(value).ok()
}

pub(super) fn orca_settings(root: &Path, home: &Path) -> AppSettings {
    let saved: OrcaSettings = orca_document(root, "settings").unwrap_or_default();
    let appearance = appearance_of(saved.theme);
    let one_terminal_theme = saved.terminal_use_separate_light_theme == Value::Bool(false);
    let terminal_theme = match appearance {
        _ if one_terminal_theme => text(&saved.terminal_theme_dark),
        Some(Appearance::Dark) => text(&saved.terminal_theme_dark),
        Some(Appearance::Light) => text(&saved.terminal_theme_light),
        _ => None,
    };
    AppSettings {
        appearance,
        terminal_theme,
        terminal_font: text(&saved.terminal_font_family)
            .filter(|font| !ORCA_DEFAULT_FONTS.contains(&font.as_str())),
        default_agent: text(&saved.default_tui_agent).filter(|agent| agent != "blank"),
        custom_shortcuts: orca_shortcuts(&home.join(".orca").join("keybindings.json")),
    }
}

fn orca_shortcuts(path: &Path) -> usize {
    let mut file: OrcaKeybindings = read_json(path).unwrap_or_default();
    let here = file.platforms.remove(ORCA_PLATFORM).unwrap_or_default();
    let actions: BTreeSet<String> = file
        .keybindings
        .into_keys()
        .chain(here.into_keys())
        .collect();
    actions.len()
}

pub(super) fn t3_settings(userdata: &Path) -> AppSettings {
    let server: T3Settings = read_json(&userdata.join("settings.json")).unwrap_or_default();
    let mut client: Value =
        read_json(&userdata.join("client-settings.json")).unwrap_or(Value::Null);
    let nested = client.get_mut("settings").map(Value::take);
    let client: T3ClientSettings =
        serde_json::from_value(nested.unwrap_or(client)).unwrap_or_default();
    AppSettings {
        appearance: appearance_of(server.default_appearance),
        terminal_font: text(&client.font_family_terminal),
        ..AppSettings::default()
    }
}
