use crate::plugins::package::is_sha256;

pub const AI_MEMORY_VERSION: &str = "3.1.1";
const RELEASES: &str = "https://github.com/akitaonrails/ai-memory/releases/download";

/// Sized for what ai-memory actually is: a ~46 MB binary plus hook scripts, with room to grow.
/// Generous next to a plugin's limits, and still nowhere near unbounded.
pub const MAX_DOWNLOAD_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_UNPACKED_BYTES: u64 = 192 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 4_000;

#[derive(Debug, Clone, PartialEq)]
pub struct ReleaseAsset {
    pub file: String,
    pub url: String,
    pub sha256_url: String,
}

/// The asset for this machine, or `None` when upstream publishes no build for it.
///
/// Windows on ARM is the real case: every other platform Alethe supports has one.
pub fn release_asset(os: &str, arch: &str) -> Option<ReleaseAsset> {
    let file = match (os, arch) {
        ("windows", "x86_64") => "ai-memory-windows-x86_64.zip",
        ("linux", "x86_64") => "ai-memory-linux-x86_64.tar.gz",
        ("linux", "aarch64") => "ai-memory-linux-aarch64.tar.gz",
        _ => return None,
    };
    let url = format!("{RELEASES}/v{AI_MEMORY_VERSION}/{file}");
    Some(ReleaseAsset {
        file: file.to_string(),
        sha256_url: format!("{url}.sha256"),
        url,
    })
}

/// The published `.sha256` is `<hash>  <filename>`; only the hash is ours to use.
pub fn parse_sha256_file(body: &str) -> Option<String> {
    let first = body.split_whitespace().next()?.to_ascii_lowercase();
    is_sha256(&first).then_some(first)
}
