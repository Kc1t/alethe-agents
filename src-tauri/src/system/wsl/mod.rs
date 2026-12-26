//! A terminal is a WSL terminal iff its cwd is a WSL UNC path
//! (`\\wsl.localhost\<distro>\...` or the legacy `\\wsl$\<distro>\...`), so nothing about
//! WSL is persisted: the distro is parsed straight out of the path.

use portable_pty::CommandBuilder;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

mod command_builder;
mod mount_paths;
mod path_dir;
pub use command_builder::command_builder_for_wsl;
pub use mount_paths::windows_paths_to_mnt;
pub use path_dir::path_is_dir;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WslPath {
    pub distro: String,
    pub linux_path: String,
}

/// A value memoized for `ttl`. A poisoned mutex degrades to a miss, never a panic.
struct TtlCache<K, V> {
    ttl: Duration,
    entries: OnceLock<Mutex<HashMap<K, (Instant, V)>>>,
}

impl<K, V> TtlCache<K, V> {
    const fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entries: OnceLock::new(),
        }
    }
}

impl<K: Eq + std::hash::Hash, V: Clone> TtlCache<K, V> {
    fn entries(&self) -> &Mutex<HashMap<K, (Instant, V)>> {
        self.entries.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn get(&self, key: &K) -> Option<V> {
        let guard = self.entries().lock().ok()?;
        let (stamp, value) = guard.get(key)?;
        (stamp.elapsed() < self.ttl).then(|| value.clone())
    }

    fn insert(&self, key: K, value: V) {
        if let Ok(mut guard) = self.entries().lock() {
            guard.insert(key, (Instant::now(), value));
        }
    }

    fn clear(&self) {
        if let Ok(mut guard) = self.entries().lock() {
            guard.clear();
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries().lock().map(|guard| guard.len()).unwrap_or(0)
    }
}

/// The `wsl` feature preference, pushed from the frontend. Off means a WSL cwd behaves exactly
/// as it did before the integration existed.
static WSL_INTEGRATION_ENABLED: AtomicBool = AtomicBool::new(true);

pub fn integration_enabled() -> bool {
    WSL_INTEGRATION_ENABLED.load(Ordering::Relaxed)
}

pub fn set_integration_enabled(enabled: bool) {
    if WSL_INTEGRATION_ENABLED.swap(enabled, Ordering::Relaxed) == enabled {
        return;
    }
    // Every probe below memoizes; a value cached under the previous state must never be served
    // under the new one.
    clear_probe_caches();
}

fn clear_probe_caches() {
    DISTRO_CACHE.clear();
    CLI_CACHE.clear();
    HOME_CACHE.clear();
    #[cfg(windows)]
    LOGIN_SHELL_CACHE.clear();
}

#[cfg(test)]
pub(crate) static TOGGLE_LOCK: Mutex<()> = Mutex::new(());

/// The single gate every WSL decision point goes through: `None` while the integration is off.
pub fn wsl_target(cwd: &str) -> Option<WslPath> {
    if !integration_enabled() {
        return None;
    }
    parse_wsl_unc(cwd)
}

pub fn parse_wsl_unc(path: &str) -> Option<WslPath> {
    let normalized = path.trim().replace('\\', "/");
    let rest = normalized.strip_prefix("//")?;

    let mut segments = rest.split('/').filter(|segment| !segment.is_empty());
    let host = segments.next()?;
    if !host.eq_ignore_ascii_case("wsl.localhost") && !host.eq_ignore_ascii_case("wsl$") {
        return None;
    }

    let distro = segments.next()?;
    let tail: Vec<&str> = segments.collect();
    let linux_path = if tail.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", tail.join("/"))
    };

    Some(WslPath {
        distro: distro.to_string(),
        linux_path,
    })
}

/// Older WSL builds ignore `WSL_UTF8` and still answer in UTF-16LE.
#[cfg_attr(not(windows), allow(dead_code))]
fn looks_utf16le(stdout: &[u8]) -> bool {
    let odd_bytes = stdout.len() / 2;
    let nuls = stdout
        .iter()
        .skip(1)
        .step_by(2)
        .filter(|b| **b == 0)
        .count();
    odd_bytes > 0 && nuls * 2 > odd_bytes
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_distro_list(stdout: &[u8]) -> Vec<String> {
    let text = if looks_utf16le(stdout) {
        let units: Vec<u16> = stdout
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(stdout).into_owned()
    };
    text.lines()
        .map(|line| line.trim_matches(|c: char| c == '\0' || c.is_whitespace()))
        .filter(|line| !line.is_empty())
        // A distro name never contains whitespace, so a diagnostic sentence is not one.
        .filter(|line| !line.chars().any(char::is_whitespace))
        .filter(|line| !line.to_ascii_lowercase().starts_with("docker-desktop"))
        .map(|line| line.to_string())
        .collect()
}

const DISTRO_CACHE_TTL: Duration = Duration::from_secs(30);
static DISTRO_CACHE: TtlCache<(), Vec<String>> = TtlCache::new(DISTRO_CACHE_TTL);

pub fn installed_distros() -> Vec<String> {
    if !integration_enabled() {
        return Vec::new();
    }

    if let Some(distros) = DISTRO_CACHE.get(&()) {
        return distros;
    }

    let distros = query_installed_distros();
    DISTRO_CACHE.insert((), distros.clone());
    distros
}

#[cfg(not(windows))]
fn query_installed_distros() -> Vec<String> {
    Vec::new()
}

#[cfg(windows)]
fn query_installed_distros() -> Vec<String> {
    let mut command = crate::process::child_env::command("wsl.exe");
    command
        .args(["-l", "-q"])
        .env("WSL_UTF8", "1")
        .stdin(std::process::Stdio::null());
    crate::git::control::hide_console(&mut command);
    let Ok(output) = command.output() else {
        return Vec::new();
    };

    if !output.status.success() {
        return Vec::new();
    }

    parse_distro_list(&output.stdout)
}

pub const PROBE_MARKER: &str = "__alethe_probe__";

pub fn probe_value(probe_output: &str) -> Option<String> {
    let mut lines = probe_output
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty());
    if let Some(value) = lines
        .clone()
        .filter_map(|line| line.strip_prefix(PROBE_MARKER))
        .next_back()
    {
        let value = value.trim();
        return (!value.is_empty()).then(|| value.to_string());
    }
    lines.next_back().map(str::to_string)
}

/// UNC root of a distro's filesystem.
pub fn distro_root_unc(distro: &str) -> String {
    format!(r"\\wsl.localhost\{distro}")
}

/// UNC path of `$HOME` inside `distro`, built from the raw probe stdout.
pub fn home_unc(distro: &str, probe_output: &str) -> Option<String> {
    let distro = distro.trim();
    if distro.is_empty() {
        return None;
    }

    let home = probe_value(probe_output).filter(|line| line.starts_with('/'))?;

    let tail = home.trim_matches('/').replace('/', "\\");
    let root = distro_root_unc(distro);
    if tail.is_empty() {
        Some(root)
    } else {
        Some(format!(r"{root}\{tail}"))
    }
}

const CLI_CACHE_TTL: Duration = Duration::from_secs(300);
static CLI_CACHE: TtlCache<(String, String), Option<String>> = TtlCache::new(CLI_CACHE_TTL);

/// The command name arrives as `$1`, never interpolated into the script.
#[cfg_attr(not(windows), allow(dead_code))]
const PROBE: &str = r#"
# Without this zsh aborts the whole script on the unmatched nvm glob below, before `command -v`
# ever runs. `setopt` is not a builtin in sh or bash, where the failure is discarded instead.
setopt no_nomatch 2>/dev/null || true
[ -r /etc/profile ] && . /etc/profile >/dev/null 2>&1
[ -r "$HOME/.profile" ] && . "$HOME/.profile" >/dev/null 2>&1
for d in "$HOME/.local/bin" "$HOME/.bun/bin" "$HOME/.cargo/bin" "$HOME/.local/share/pnpm" "$HOME/.volta/bin" "$HOME/.opencode/bin" "$HOME/.npm-global/bin" "$HOME/.local/share/mise/shims" "$HOME/.asdf/shims" "$HOME"/.nvm/versions/node/*/bin; do
  [ -d "$d" ] && PATH="$d:$PATH"
done
export PATH
resolved=$(command -v -- "$1") || exit 1
printf '%s%s\n' "$0" "$resolved"
"#;

#[cfg_attr(not(windows), allow(dead_code))]
pub fn probe_command_args(shell: &str, interactive: bool, command: &str) -> Vec<String> {
    let shell = shell.trim();
    let (program, flags) = if interactive && shell.starts_with('/') {
        (shell, "-lic")
    } else if interactive {
        ("/bin/sh", "-lic")
    } else {
        ("/bin/sh", "-lc")
    };

    vec![
        "-e".to_string(),
        program.to_string(),
        flags.to_string(),
        PROBE.to_string(),
        PROBE_MARKER.to_string(),
        command.to_string(),
    ]
}

const EXEC_RESOLVED: &str = r#"exec "$0" "$@""#;

pub fn resolved_command_args(shell: &str, resolved: &str, extra_args: &[String]) -> Vec<String> {
    let (program, flags) = posix_login_shell(shell);

    let mut args = vec![
        "-e".to_string(),
        program,
        flags.to_string(),
        EXEC_RESOLVED.to_string(),
        resolved.to_string(),
    ];
    args.extend(extra_args.iter().cloned());
    args
}

const POSIX_SHELLS: [&str; 9] = [
    "sh", "bash", "dash", "ash", "zsh", "ksh", "ksh93", "mksh", "yash",
];

pub(crate) fn posix_login_shell(shell: &str) -> (String, &'static str) {
    let shell = shell.trim();
    let name = shell.rsplit('/').next().unwrap_or_default();
    if shell.starts_with('/') && POSIX_SHELLS.contains(&name) {
        (shell.to_string(), "-lic")
    } else {
        ("/bin/sh".to_string(), "-lc")
    }
}

/// Field 7 of a `getent passwd` line: the account's login shell.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_login_shell(getent_output: &str) -> Option<String> {
    let line = probe_value(getent_output)?;
    let fields: Vec<&str> = line.split(':').collect();
    let shell = fields.get(6)?.trim();
    if shell.starts_with('/') {
        Some(shell.to_string())
    } else {
        None
    }
}

/// Interop puts the Windows PATH on the guest PATH, so `command -v` can answer with a Windows
/// binary under `/mnt/<drive>`, which cannot run inside the distro.
#[cfg_attr(not(windows), allow(dead_code))]
fn is_windows_drive_mount(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("/mnt/") else {
        return false;
    };
    let drive = rest.split('/').next().unwrap_or_default();
    drive.len() == 1 && drive.starts_with(|c: char| c.is_ascii_alphabetic())
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn probe_resolved_path(probe_output: &str) -> Option<String> {
    probe_value(probe_output)
        .filter(|line| line.starts_with('/'))
        .filter(|line| !is_windows_drive_mount(line))
}

fn is_valid_command_name(command: &str) -> bool {
    !command.is_empty()
        && command
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

pub fn find_cli_in_distro(distro: &str, command: &str) -> Option<String> {
    resolve_cli_in_distro(distro, command, false)
}

pub fn resolve_cli_in_distro(distro: &str, command: &str, refresh: bool) -> Option<String> {
    if !integration_enabled() {
        return None;
    }
    if distro.trim().is_empty() || !is_valid_command_name(command) {
        return None;
    }

    let key = (distro.to_string(), command.to_string());
    if !refresh {
        if let Some(resolved) = CLI_CACHE.get(&key) {
            return resolved;
        }
    }

    let resolved = probe_cli_in_distro(distro, command);
    CLI_CACHE.insert(key, resolved.clone());
    resolved
}

#[cfg(not(windows))]
fn probe_cli_in_distro(_distro: &str, _command: &str) -> Option<String> {
    None
}

#[cfg(windows)]
const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

#[cfg(windows)]
pub(crate) struct WslOutput {
    pub success: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

#[cfg(windows)]
pub(crate) fn wsl_output(distro: &str, args: &[String], timeout: Duration) -> Option<WslOutput> {
    use std::io::Read;
    use std::process::Stdio;

    let mut command = crate::process::child_env::command("wsl.exe");
    crate::git::control::hide_console(&mut command);
    let mut child = command
        .arg("-d")
        .arg(distro)
        .args(args)
        .env("WSL_UTF8", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;

    let mut child_stdout = child.stdout.take()?;
    let mut child_stderr = child.stderr.take()?;
    let (out_sender, out_receiver) = std::sync::mpsc::channel();
    let (err_sender, err_receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = child_stdout.read_to_end(&mut buffer);
        let _ = out_sender.send(buffer);
    });
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = child_stderr.read_to_end(&mut buffer);
        let _ = err_sender.send(buffer);
    });

    let deadline = Instant::now() + timeout;
    let Ok(stdout) = out_receiver.recv_timeout(timeout) else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let remaining = deadline.saturating_duration_since(Instant::now());
    let stderr = err_receiver.recv_timeout(remaining).unwrap_or_default();
    let success = wait_until(&mut child, deadline)?;

    Some(WslOutput {
        success,
        stdout,
        stderr,
    })
}

/// `None` when the child outlived the deadline, in which case it is killed and reaped.
#[cfg(windows)]
fn wait_until(child: &mut std::process::Child, deadline: Instant) -> Option<bool> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status.success()),
            Ok(None) => {}
            Err(_) => return None,
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[cfg(windows)]
fn wsl_stdout(distro: &str, args: &[String], timeout: Duration) -> Option<Vec<u8>> {
    wsl_output(distro, args, timeout).map(|output| output.stdout)
}

#[cfg(not(windows))]
pub(crate) fn distro_login_shell(_distro: &str) -> String {
    "/bin/sh".to_string()
}

#[cfg(windows)]
static LOGIN_SHELL_CACHE: TtlCache<String, String> = TtlCache::new(CLI_CACHE_TTL);

#[cfg(windows)]
pub(crate) fn distro_login_shell(distro: &str) -> String {
    let key = distro.to_string();
    if let Some(shell) = LOGIN_SHELL_CACHE.get(&key) {
        return shell;
    }

    let args = [
        "-e".to_string(),
        "/bin/sh".to_string(),
        "-lc".to_string(),
        r#"printf '%s%s\n' "$0" "$(getent passwd "$(id -un)")""#.to_string(),
        PROBE_MARKER.to_string(),
    ];
    let shell = wsl_stdout(distro, &args, PROBE_TIMEOUT)
        .and_then(|stdout| parse_login_shell(&String::from_utf8_lossy(&stdout)))
        .unwrap_or_else(|| "/bin/sh".to_string());

    LOGIN_SHELL_CACHE.insert(key, shell.clone());
    shell
}

#[cfg(windows)]
fn probe_cli_in_distro(distro: &str, command: &str) -> Option<String> {
    let shell = distro_login_shell(distro);
    for interactive in [true, false] {
        let args = probe_command_args(&shell, interactive, command);
        let Some(output) = wsl_output(distro, &args, PROBE_TIMEOUT) else {
            continue;
        };
        if !output.success {
            continue;
        }
        // `WSL_UTF8=1` keeps wsl.exe's own error text UTF-8 too, so this read never sees UTF-16LE.
        let resolved = probe_resolved_path(&String::from_utf8_lossy(&output.stdout));
        if resolved.is_some() {
            return resolved;
        }
    }
    None
}

static HOME_CACHE: TtlCache<String, Option<String>> = TtlCache::new(CLI_CACHE_TTL);

/// UNC path of the distro's home directory. Cached for 5 minutes, negatives included.
pub fn distro_home_unc(distro: &str) -> Option<String> {
    if !integration_enabled() {
        return None;
    }
    if distro.trim().is_empty() {
        return None;
    }

    let key = distro.to_string();
    if let Some(resolved) = HOME_CACHE.get(&key) {
        return resolved;
    }

    let resolved = probe_home(distro).and_then(|output| home_unc(distro, &output));
    HOME_CACHE.insert(key, resolved.clone());
    resolved
}

#[cfg(not(windows))]
fn probe_home(_distro: &str) -> Option<String> {
    None
}

#[cfg(windows)]
fn probe_home(distro: &str) -> Option<String> {
    // The marker travels as `$0`, so nothing is interpolated into the script.
    let args = [
        "-e",
        "/bin/sh",
        "-lc",
        r#"printf '%s%s\n' "$0" "$HOME""#,
        PROBE_MARKER,
    ]
    .map(str::to_string);
    let stdout = wsl_stdout(distro, &args, PROBE_TIMEOUT)?;
    Some(String::from_utf8_lossy(&stdout).to_string())
}

#[tauri::command]
pub fn set_wsl_integration_enabled(enabled: bool) {
    set_integration_enabled(enabled);
}

#[tauri::command]
pub async fn list_wsl_distros() -> Vec<String> {
    tokio::task::spawn_blocking(installed_distros)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn find_wsl_cli(
    distro: String,
    command: String,
    refresh: Option<bool>,
) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        resolve_cli_in_distro(&distro, &command, refresh.unwrap_or(false))
    })
    .await
    .unwrap_or(None)
}

#[tauri::command]
pub async fn wsl_distro_home(distro: String) -> Option<String> {
    tokio::task::spawn_blocking(move || distro_home_unc(&distro))
        .await
        .unwrap_or(None)
}

#[cfg(test)]
mod tests;
