use std::ffi::OsStr;
use std::path::Path;
use std::sync::OnceLock;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Wry;

const DMABUF_OVERRIDE_VAR: &str = "ALETHE_DMABUF";
const WEBKIT_DISABLE_DMABUF_VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
const DMABUF_INIT_SCRIPT: &str = "window.__ALETHE_DMABUF__ = true;";
const APPIMAGE_VAR: &str = "APPIMAGE";
const APP_EVENT_KIND: &str = "webview.rendering";
const DRM_SYSFS_PATH: &str = "/sys/class/drm";
const DRM_VENDOR_REL_PATH: &str = "device/vendor";
const MIN_WEBKIT_VERSION: (u32, u32) = (2, 52);
const VENDOR_INTEL: &str = "0x8086";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum DmabufDecision {
    ForcedOn,
    ForcedOff,
    DisabledByEnv,
    AppImage,
    OldWebkitGtk,
    NoGpu,
    UnsupportedGpu,
    SupportedGpu,
}

impl DmabufDecision {
    fn is_enabled(self) -> bool {
        matches!(self, Self::ForcedOn | Self::SupportedGpu)
    }

    fn reason(self) -> &'static str {
        match self {
            Self::ForcedOn => "forced_on",
            Self::ForcedOff => "forced_off",
            Self::DisabledByEnv => "disabled_by_env",
            Self::AppImage => "appimage",
            Self::OldWebkitGtk => "old_webkitgtk",
            Self::NoGpu => "no_gpu",
            Self::UnsupportedGpu => "unsupported_gpu",
            Self::SupportedGpu => "supported_gpu",
        }
    }
}

struct WebviewRenderingState {
    decision: DmabufDecision,
    webkit_version: (u32, u32),
    vendors: Vec<String>,
}

static RENDERING_STATE: OnceLock<WebviewRenderingState> = OnceLock::new();

pub(crate) fn configure() {
    let state = RENDERING_STATE.get_or_init(detect_rendering_state);
    if state.decision.is_enabled() {
        std::env::remove_var(WEBKIT_DISABLE_DMABUF_VAR);
    } else {
        // Work around known Wayland/DMABUF WebKitGTK rendering bugs ("Error 71") on Linux:
        // https://v2.tauri.app/develop/debug/linux-graphics/
        std::env::set_var(WEBKIT_DISABLE_DMABUF_VAR, "1");
    }
}

pub(crate) fn record_mode() {
    let Some(state) = RENDERING_STATE.get() else {
        return;
    };
    let message = format_mode_message(state.decision, state.webkit_version, &state.vendors);
    let _ = crate::system::logging::record_app_event(APP_EVENT_KIND.to_string(), message);
}

pub(crate) fn plugin() -> TauriPlugin<Wry> {
    let builder = Builder::new("webview-rendering");
    let enabled = RENDERING_STATE
        .get()
        .is_some_and(|state| state.decision.is_enabled());
    if enabled {
        builder.js_init_script(DMABUF_INIT_SCRIPT).build()
    } else {
        builder.build()
    }
}

fn detect_rendering_state() -> WebviewRenderingState {
    let override_value = std::env::var_os(DMABUF_OVERRIDE_VAR);
    let disable_dmabuf_value = std::env::var_os(WEBKIT_DISABLE_DMABUF_VAR);
    let is_appimage = std::env::var_os(APPIMAGE_VAR).is_some();
    let webkit_version = runtime_webkit_version();
    let vendors = read_gpu_vendors(Path::new(DRM_SYSFS_PATH));
    let decision = decide_dmabuf(
        override_value.as_deref(),
        disable_dmabuf_value.as_deref(),
        is_appimage,
        webkit_version,
        &vendors,
    );
    WebviewRenderingState {
        decision,
        webkit_version,
        vendors,
    }
}

fn format_mode_message(
    decision: DmabufDecision,
    webkit_version: (u32, u32),
    vendors: &[impl AsRef<str>],
) -> String {
    let mode = if decision.is_enabled() { "on" } else { "off" };
    let gpus = if vendors.is_empty() {
        "none".to_string()
    } else {
        vendors
            .iter()
            .map(AsRef::as_ref)
            .collect::<Vec<_>>()
            .join(",")
    };
    format!(
        "dmabuf={mode} reason={} webkit={}.{} gpus={gpus}",
        decision.reason(),
        webkit_version.0,
        webkit_version.1
    )
}

fn runtime_webkit_version() -> (u32, u32) {
    unsafe {
        (
            webkit2gtk::ffi::webkit_get_major_version(),
            webkit2gtk::ffi::webkit_get_minor_version(),
        )
    }
}

fn read_gpu_vendors(drm_dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(drm_dir) else {
        return Vec::new();
    };
    let mut vendors = Vec::new();
    for entry in entries.flatten() {
        let vendor_path = entry.path().join(DRM_VENDOR_REL_PATH);
        if let Ok(raw) = std::fs::read_to_string(vendor_path) {
            let vendor = raw.trim().to_ascii_lowercase();
            if !vendors.contains(&vendor) {
                vendors.push(vendor);
            }
        }
    }
    vendors
}

fn decide_dmabuf(
    override_value: Option<&OsStr>,
    disable_dmabuf_value: Option<&OsStr>,
    is_appimage: bool,
    webkit_version: (u32, u32),
    vendors: &[impl AsRef<str>],
) -> DmabufDecision {
    match override_value.and_then(OsStr::to_str) {
        Some("1") => return DmabufDecision::ForcedOn,
        Some("0") => return DmabufDecision::ForcedOff,
        _ => {}
    }

    if matches!(disable_dmabuf_value, Some(value) if value != OsStr::new("0")) {
        return DmabufDecision::DisabledByEnv;
    }

    if is_appimage {
        return DmabufDecision::AppImage;
    }

    if webkit_version < MIN_WEBKIT_VERSION {
        return DmabufDecision::OldWebkitGtk;
    }

    if vendors.is_empty() {
        return DmabufDecision::NoGpu;
    }

    if !vendors
        .iter()
        .all(|vendor| vendor.as_ref().eq_ignore_ascii_case(VENDOR_INTEL))
    {
        return DmabufDecision::UnsupportedGpu;
    }

    DmabufDecision::SupportedGpu
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::path::PathBuf;

    const VENDOR_AMD: &str = "0x1002";
    const VENDOR_NVIDIA: &str = "0x10de";

    struct TempDrmDir(PathBuf);

    impl TempDrmDir {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir()
                .join(format!("alethe-webview-drm-{label}-{}", nanoid::nanoid!(8)));
            std::fs::create_dir_all(&path).expect("create temp drm dir");
            Self(path)
        }
    }

    impl Drop for TempDrmDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn override_beats_all_automatic_checks_and_opt_out() {
        assert_eq!(
            decide_dmabuf(
                Some(OsStr::new("1")),
                Some(OsStr::new("1")),
                true,
                (2, 40),
                &[VENDOR_NVIDIA],
            ),
            DmabufDecision::ForcedOn
        );
        assert_eq!(
            decide_dmabuf(
                Some(OsStr::new("1")),
                Some(OsStr::new("")),
                false,
                (2, 52),
                &[VENDOR_INTEL],
            ),
            DmabufDecision::ForcedOn
        );
        assert_eq!(
            decide_dmabuf(Some(OsStr::new("1")), None, true, (2, 40), &[] as &[&str]),
            DmabufDecision::ForcedOn
        );
        assert_eq!(
            decide_dmabuf(Some(OsStr::new("0")), None, false, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::ForcedOff
        );
        assert_eq!(
            decide_dmabuf(
                Some(OsStr::new("auto")),
                None,
                false,
                (2, 52),
                &[VENDOR_INTEL],
            ),
            DmabufDecision::SupportedGpu
        );
        assert_eq!(
            decide_dmabuf(Some(OsStr::new("")), None, false, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::SupportedGpu
        );
        assert_eq!(
            decide_dmabuf(Some(OsStr::new("1")), None, false, (2, 52), &[VENDOR_AMD]),
            DmabufDecision::ForcedOn
        );
    }

    #[test]
    fn existing_opt_out_keeps_automatic_off_on_intel() {
        for value in ["1", "", "true"] {
            assert_eq!(
                decide_dmabuf(
                    None,
                    Some(OsStr::new(value)),
                    false,
                    (2, 52),
                    &[VENDOR_INTEL],
                ),
                DmabufDecision::DisabledByEnv
            );
        }
        assert_eq!(
            decide_dmabuf(None, Some(OsStr::new("0")), false, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::SupportedGpu
        );
    }

    #[test]
    fn automatic_enables_for_intel_only() {
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::SupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_AMD]),
            DmabufDecision::UnsupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_INTEL, VENDOR_AMD]),
            DmabufDecision::UnsupportedGpu
        );
    }

    #[test]
    fn automatic_disables_for_nvidia_mixed_unknown_or_missing_gpu() {
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_NVIDIA]),
            DmabufDecision::UnsupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_INTEL, VENDOR_NVIDIA]),
            DmabufDecision::UnsupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &["0x1234"]),
            DmabufDecision::UnsupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[] as &[&str]),
            DmabufDecision::NoGpu
        );
    }

    #[test]
    fn automatic_disables_for_appimage() {
        assert_eq!(
            decide_dmabuf(None, None, true, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::AppImage
        );
    }

    #[test]
    fn automatic_checks_minimum_webkit_version() {
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 50), &[VENDOR_INTEL]),
            DmabufDecision::OldWebkitGtk
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (2, 52), &[VENDOR_INTEL]),
            DmabufDecision::SupportedGpu
        );
        assert_eq!(
            decide_dmabuf(None, None, false, (3, 0), &[VENDOR_INTEL]),
            DmabufDecision::SupportedGpu
        );
    }

    #[test]
    fn each_off_case_reports_its_own_reason() {
        let off_cases = [
            (
                decide_dmabuf(Some(OsStr::new("0")), None, false, (2, 52), &[VENDOR_INTEL]),
                "forced_off",
            ),
            (
                decide_dmabuf(None, Some(OsStr::new("1")), false, (2, 52), &[VENDOR_INTEL]),
                "disabled_by_env",
            ),
            (
                decide_dmabuf(None, None, true, (2, 52), &[VENDOR_INTEL]),
                "appimage",
            ),
            (
                decide_dmabuf(None, None, false, (2, 50), &[VENDOR_INTEL]),
                "old_webkitgtk",
            ),
            (
                decide_dmabuf(None, None, false, (2, 52), &[] as &[&str]),
                "no_gpu",
            ),
            (
                decide_dmabuf(None, None, false, (2, 52), &[VENDOR_AMD]),
                "unsupported_gpu",
            ),
        ];

        let mut reasons = HashSet::new();
        for (decision, expected_reason) in off_cases {
            assert!(!decision.is_enabled());
            assert_eq!(decision.reason(), expected_reason);
            assert!(reasons.insert(decision.reason()));
        }

        assert!(DmabufDecision::ForcedOn.is_enabled());
        assert_eq!(DmabufDecision::ForcedOn.reason(), "forced_on");
        assert!(DmabufDecision::SupportedGpu.is_enabled());
        assert_eq!(DmabufDecision::SupportedGpu.reason(), "supported_gpu");
    }

    #[test]
    fn formats_mode_message() {
        assert_eq!(
            format_mode_message(DmabufDecision::SupportedGpu, (2, 52), &[VENDOR_INTEL]),
            "dmabuf=on reason=supported_gpu webkit=2.52 gpus=0x8086"
        );
        assert_eq!(
            format_mode_message(
                DmabufDecision::UnsupportedGpu,
                (2, 52),
                &[VENDOR_INTEL, VENDOR_NVIDIA],
            ),
            "dmabuf=off reason=unsupported_gpu webkit=2.52 gpus=0x8086,0x10de"
        );
        assert_eq!(
            format_mode_message(DmabufDecision::NoGpu, (2, 50), &[] as &[&str]),
            "dmabuf=off reason=no_gpu webkit=2.50 gpus=none"
        );
        assert_eq!(
            format_mode_message(DmabufDecision::DisabledByEnv, (2, 52), &[VENDOR_INTEL]),
            "dmabuf=off reason=disabled_by_env webkit=2.52 gpus=0x8086"
        );
    }

    #[test]
    fn read_gpu_vendors_ignores_connectors_and_missing_dirs() {
        let missing = std::env::temp_dir().join(format!("alethe-missing-{}", nanoid::nanoid!(8)));
        assert!(read_gpu_vendors(&missing).is_empty());

        let drm = TempDrmDir::new("mixed");
        std::fs::create_dir_all(drm.0.join("card1/device")).expect("create card1");
        std::fs::write(drm.0.join("card1/device/vendor"), "0x8086\n").expect("write card1 vendor");
        std::fs::create_dir_all(drm.0.join("renderD128/device")).expect("create render node");
        std::fs::write(drm.0.join("renderD128/device/vendor"), "0x8086\n")
            .expect("write render node vendor");
        std::fs::create_dir_all(drm.0.join("card1-DP-1")).expect("create connector");
        std::fs::write(drm.0.join("version"), "drm 1.1.0\n").expect("write version");

        assert_eq!(read_gpu_vendors(&drm.0), vec![VENDOR_INTEL]);

        std::fs::create_dir_all(drm.0.join("card2/device")).expect("create card2");
        std::fs::write(drm.0.join("card2/device/vendor"), "0x10de\n").expect("write card2 vendor");
        let mut vendors = read_gpu_vendors(&drm.0);
        vendors.sort();
        assert_eq!(vendors, vec![VENDOR_NVIDIA, VENDOR_INTEL]);
    }

    #[test]
    fn runtime_webkit_version_reads_major_version() {
        let (major, _minor) = runtime_webkit_version();
        assert!(major >= 2);
    }
}
