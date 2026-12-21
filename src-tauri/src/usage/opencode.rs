use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const LIMITS_PATH: &str = "/api/experimental/usage/limits";
const READ_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Serialize, PartialEq)]
pub struct OpenCodeUsageWindow {
    pub label: String,
    pub used_percent: f64,
    pub limited: bool,
    pub resets_at: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct OpenCodeUsage {
    pub status: String,
    pub workspace: Option<String>,
    pub windows: Vec<OpenCodeUsageWindow>,
}

fn empty(status: &str) -> OpenCodeUsage {
    OpenCodeUsage {
        status: status.into(),
        workspace: None,
        windows: vec![],
    }
}

fn parse_usage(payload: &Value) -> OpenCodeUsage {
    let Some(data) = payload.get("data") else {
        eprintln!("[opencode_usage] the limits answer has no data field");
        return empty("unavailable");
    };
    if data.is_null() {
        return empty("no_auth");
    }
    if !data["go"].is_object() {
        return OpenCodeUsage {
            status: "no_go".into(),
            workspace: data["workspace"]["name"].as_str().map(str::to_owned),
            windows: vec![],
        };
    }
    let windows = ["rolling", "weekly", "monthly"]
        .into_iter()
        .filter_map(|label| {
            let meter = &data["go"][label];
            let percent = meter["percent"].as_f64()?;
            if !percent.is_finite() || percent < 0.0 {
                return None;
            }
            let resets_at = meter["resetsAt"]
                .as_i64()
                .and_then(chrono::DateTime::from_timestamp_millis)
                .map(|stamp| stamp.to_rfc3339())
                .unwrap_or_default();
            Some(OpenCodeUsageWindow {
                label: label.into(),
                used_percent: percent,
                limited: meter["limited"].as_bool().unwrap_or(false),
                resets_at,
            })
        })
        .collect::<Vec<_>>();
    OpenCodeUsage {
        status: if windows.is_empty() {
            "unavailable"
        } else {
            "ready"
        }
        .into(),
        workspace: data["workspace"]["name"].as_str().map(str::to_owned),
        windows,
    }
}

#[tauri::command]
pub async fn get_opencode_usage() -> Result<OpenCodeUsage, String> {
    let Some(binary) = crate::agents::cli_resolver::find_windows_cli_launcher("opencode") else {
        return Ok(empty("not_installed"));
    };
    let mut cmd = crate::process::child_env::command(&binary);
    cmd.args(["api", "GET", LIMITS_PATH])
        .stdin(std::process::Stdio::null());
    crate::git::control::hide_console(&mut cmd);
    let mut cmd = tokio::process::Command::from(cmd);
    cmd.kill_on_drop(true);
    let output = match tokio::time::timeout(READ_TIMEOUT, cmd.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => {
            eprintln!("[opencode_usage] could not start {binary:?}: {e}");
            return Ok(empty("unavailable"));
        }
        Err(_) => {
            eprintln!(
                "[opencode_usage] opencode api did not answer within {}s",
                READ_TIMEOUT.as_secs()
            );
            return Ok(empty("unavailable"));
        }
    };
    if !output.status.success() {
        eprintln!(
            "[opencode_usage] opencode api exited with {}; the limits route needs opencode 2.x",
            output.status
        );
        return Ok(empty("unavailable"));
    }
    let Ok(payload) = serde_json::from_slice::<Value>(&output.stdout) else {
        eprintln!("[opencode_usage] opencode api printed no JSON");
        return Ok(empty("unavailable"));
    };
    Ok(parse_usage(&payload))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "Requires opencode with an OpenCode account sign-in"]
    async fn reads_live_go_limits() {
        let usage = get_opencode_usage()
            .await
            .expect("opencode usage read succeeds");
        assert_eq!(usage.status, "ready");
        assert_eq!(usage.windows.len(), 3);
    }

    #[test]
    fn parses_go_meters_and_reset_times() {
        let usage = parse_usage(
            &serde_json::json!({"location": {"directory": "/x"}, "data": {
                "workspace": {"id": "wrk", "name": "Personal", "usageURL": "https://example.test"},
                "budgets": [],
                "go": {
                    "rolling": {"percent": 12.5, "limited": false, "resetsAt": 1798311420000_i64},
                    "weekly": {"percent": 100, "limited": true, "resetsAt": 1798412400000_i64},
                    "monthly": {"percent": 34, "limited": false, "resetsAt": 1798312680000_i64}
                }
            }}),
        );
        assert_eq!(usage.status, "ready");
        assert_eq!(usage.workspace.as_deref(), Some("Personal"));
        assert_eq!(usage.windows.len(), 3);
        assert_eq!(usage.windows[0].label, "rolling");
        assert_eq!(usage.windows[0].used_percent, 12.5);
        assert!(usage.windows[1].limited);
        assert_eq!(usage.windows[2].resets_at, "2026-12-26T19:18:00+00:00");
    }

    #[test]
    fn no_account_sign_in_is_no_auth_instead_of_zero() {
        let usage =
            parse_usage(&serde_json::json!({"location": {"directory": "/x"}, "data": null}));
        assert_eq!(usage, empty("no_auth"));
    }

    #[test]
    fn a_workspace_without_go_is_no_go() {
        let usage = parse_usage(
            &serde_json::json!({"data": {"workspace": {"id": "w", "name": "Zen", "usageURL": "u"}, "budgets": []}}),
        );
        assert_eq!(usage.status, "no_go");
        assert_eq!(usage.workspace.as_deref(), Some("Zen"));
    }

    #[test]
    fn an_answer_without_data_is_unavailable_not_no_auth() {
        assert_eq!(
            parse_usage(&serde_json::json!({"error": "x"})).status,
            "unavailable"
        );
    }
}
