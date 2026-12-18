//! The provider catalog commands. The data lives in `alethe-voice-common`; these only expose it.

use super::catalog::{self, ProviderCatalog};
use super::openrouter::{self, LiveModel};

#[tauri::command]
pub fn voice_provider_catalog() -> Vec<&'static ProviderCatalog> {
    catalog::all()
}

#[tauri::command]
pub async fn voice_openrouter_models(kind: String) -> Result<Vec<LiveModel>, String> {
    openrouter::live_models(&kind).await
}
