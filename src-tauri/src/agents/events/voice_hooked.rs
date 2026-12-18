use std::sync::OnceLock;

/// The PTYs whose last hook settings file carried the voice hooks. A Claude launched before voice
/// was turned on has no PermissionRequest/Stop hooks, so voice must not target it. Lives in Rust so
/// it survives a webview reload.
#[derive(Default)]
pub(crate) struct VoiceHookedPtys {
    planners: std::sync::Mutex<std::collections::HashSet<String>>,
}

impl VoiceHookedPtys {
    pub(crate) fn note(&self, planner: &str, voice: bool) {
        if let Ok(mut planners) = self.planners.lock() {
            if voice {
                planners.insert(planner.to_string());
            } else {
                planners.remove(planner);
            }
        }
    }

    pub(crate) fn list(&self) -> Vec<String> {
        let mut planners: Vec<String> = self
            .planners
            .lock()
            .map(|planners| planners.iter().cloned().collect())
            .unwrap_or_default();
        planners.sort();
        planners
    }
}

pub(super) fn voice_hooked_ptys() -> &'static VoiceHookedPtys {
    static HOOKED: OnceLock<VoiceHookedPtys> = OnceLock::new();
    HOOKED.get_or_init(VoiceHookedPtys::default)
}
