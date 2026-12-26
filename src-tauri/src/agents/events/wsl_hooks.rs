/// Rewrites the Windows paths in every hook `command` (and its `args`) to WSL mounts. HTTP hook
/// URLs are left alone.
pub(super) fn convert_hook_commands_to_wsl(value: &mut serde_json::Value) {
    use serde_json::Value;
    match value {
        Value::Object(map) => {
            for (key, child) in map.iter_mut() {
                match (key.as_str(), child) {
                    ("command", Value::String(command)) => {
                        *command = crate::system::wsl::windows_paths_to_mnt(command);
                    }
                    ("args", Value::Array(args)) => {
                        for arg in args.iter_mut() {
                            if let Value::String(arg) = arg {
                                *arg = crate::system::wsl::windows_paths_to_mnt(arg);
                            }
                        }
                    }
                    (_, child) => convert_hook_commands_to_wsl(child),
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(convert_hook_commands_to_wsl),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::convert_hook_commands_to_wsl;

    #[test]
    fn wsl_hook_commands_get_mount_paths_and_http_hooks_are_untouched() {
        let mut settings = serde_json::json!({
            "hooks": { "Stop": [{ "hooks": [
                { "type": "command", "command": r"C:\Users\PC\tools\ai-memory.exe --data-dir C:\Users\PC\data hook --event stop --server-url http://127.0.0.1:49374" },
                { "type": "command", "command": r"C:\bin\x.exe", "args": [r"D:\cfg\a.json", "--flag"] },
                { "type": "http", "url": "http://127.0.0.1:9123/hook" }
            ] }] }
        });
        convert_hook_commands_to_wsl(&mut settings);
        let hooks = &settings["hooks"]["Stop"][0]["hooks"];
        assert_eq!(
            hooks[0]["command"],
            "/mnt/c/Users/PC/tools/ai-memory.exe --data-dir /mnt/c/Users/PC/data hook --event stop --server-url http://127.0.0.1:49374"
        );
        assert_eq!(hooks[1]["command"], "/mnt/c/bin/x.exe");
        assert_eq!(
            hooks[1]["args"],
            serde_json::json!(["/mnt/d/cfg/a.json", "--flag"])
        );
        assert_eq!(hooks[2]["url"], "http://127.0.0.1:9123/hook");
    }
}
