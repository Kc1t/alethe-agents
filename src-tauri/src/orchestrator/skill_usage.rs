//! The quota readings the `alethe` skill saved, read as data for the playbooks editor. Never written here.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::Value;

use super::provider_catalog::read_bounded;
use super::skill_policy::skill_policy_path;

// `USAGE_FILE` in the skill's orchestrate.py, saved next to the policy.
const SKILL_USAGE_FILE: &str = "alethe-usage.json";
const SKILL_USAGE_VERSION: u64 = 1;
const MAX_USAGE_BYTES: u64 = 1 << 20;

#[derive(Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUsageWindow {
    used_percent: f64,
    resets_at: String,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUsageReading {
    observed_at: String,
    windows: BTreeMap<String, SkillUsageWindow>,
}

#[derive(Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUsage {
    providers: BTreeMap<String, SkillUsageReading>,
}

#[derive(serde::Deserialize)]
struct RawUsage {
    version: u64,
    providers: BTreeMap<String, Value>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReading {
    observed_at: String,
    windows: BTreeMap<String, Value>,
}

// Entries are read one by one so a malformed one does not hide the others.
fn read_reading(value: Value) -> Option<SkillUsageReading> {
    let raw: RawReading = serde_json::from_value(value).ok()?;
    Some(SkillUsageReading {
        observed_at: raw.observed_at,
        windows: raw
            .windows
            .into_iter()
            .filter_map(|(id, window)| Some((id, serde_json::from_value(window).ok()?)))
            .collect(),
    })
}

fn read_usage(path: &Path) -> SkillUsage {
    let raw = read_bounded(path, MAX_USAGE_BYTES)
        .and_then(|text| serde_json::from_str::<RawUsage>(&text).ok())
        .filter(|raw| raw.version == SKILL_USAGE_VERSION);
    let Some(raw) = raw else {
        return SkillUsage::default();
    };
    SkillUsage {
        providers: raw
            .providers
            .into_iter()
            .filter_map(|(id, reading)| Some((id, read_reading(reading)?)))
            .collect(),
    }
}

#[tauri::command(async)]
pub fn orchestrator_skill_usage() -> SkillUsage {
    skill_policy_path()
        .map(|policy| read_usage(&policy.with_file_name(SKILL_USAGE_FILE)))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use serde_json::json;

    use super::*;

    struct Temp(PathBuf);

    impl Temp {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("alethe-skill-usage-{label}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn file(&self, body: &[u8]) -> PathBuf {
            let path = self.0.join(SKILL_USAGE_FILE);
            fs::write(&path, body).unwrap();
            path
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn reading() -> Value {
        json!({
            "provider": "claude",
            "windows": { "5h": { "usedPercent": 4.5, "resetsAt": "2026-12-30T10:00:00+00:00" } },
            "observedAt": "2026-12-30T08:00:00+00:00",
            "source": "stream-json"
        })
    }

    fn document(version: u64) -> Vec<u8> {
        json!({ "version": version, "providers": { "claude": reading() }, "samples": [] })
            .to_string()
            .into_bytes()
    }

    #[test]
    fn readings_are_returned_without_samples_or_source_and_the_file_is_left_alone() {
        let temp = Temp::new("read");
        let path = temp.file(&document(1));
        assert_eq!(
            serde_json::to_value(read_usage(&path)).unwrap(),
            json!({ "providers": { "claude": {
                "observedAt": "2026-12-30T08:00:00+00:00",
                "windows": { "5h": { "usedPercent": 4.5, "resetsAt": "2026-12-30T10:00:00+00:00" } }
            } } })
        );
        assert_eq!(fs::read(&path).unwrap(), document(1));
    }

    #[test]
    fn a_malformed_provider_or_window_is_dropped_and_the_rest_is_kept() {
        let temp = Temp::new("malformed");
        let body = json!({ "version": 1, "providers": {
            "claude": {
                "observedAt": "2026-12-30T08:00:00+00:00",
                "windows": {
                    "5h": { "usedPercent": "4", "resetsAt": "2026-12-30T10:00:00+00:00" },
                    "opus": null,
                    "week": { "usedPercent": 9, "resetsAt": "2027-01-02T00:00:00+00:00" }
                }
            },
            "codex": { "windows": {} },
            "agy": "broken"
        } });
        let usage = read_usage(&temp.file(body.to_string().as_bytes()));
        assert_eq!(usage.providers.keys().collect::<Vec<_>>(), ["claude"]);
        assert_eq!(
            usage.providers["claude"].windows.keys().collect::<Vec<_>>(),
            ["week"]
        );
    }

    #[test]
    fn a_missing_unsupported_oversized_or_non_regular_file_is_empty() {
        let temp = Temp::new("unusable");
        assert!(read_usage(&temp.0.join(SKILL_USAGE_FILE))
            .providers
            .is_empty());
        assert!(read_usage(&temp.0).providers.is_empty());
        for body in [document(2), b"{".to_vec(), vec![0xff, 0xfe]] {
            assert!(read_usage(&temp.file(&body)).providers.is_empty());
        }

        let mut large = document(1);
        large.resize(MAX_USAGE_BYTES as usize, b' ');
        assert_eq!(read_usage(&temp.file(&large)).providers.len(), 1);
        large.push(b' ');
        assert!(read_usage(&temp.file(&large)).providers.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_file_is_not_followed() {
        let temp = Temp::new("link");
        let target = temp.0.join("target.json");
        fs::write(&target, document(1)).unwrap();
        let link = temp.0.join(SKILL_USAGE_FILE);
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(read_usage(&link).providers.is_empty());
    }
}
