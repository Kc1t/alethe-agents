use std::path::PathBuf;

fn main() {
    stage_remote_page_assets();

    tauri_build::build()
}

/// The remote-control web page serves xterm straight from `node_modules`, which only exists after
/// `npm install`. Copying the files into OUT_DIR keeps `cargo check`/`cargo test` working without
/// it (CI's Rust job never installs npm packages): a missing file becomes a stub that says so in
/// the browser console, plus a build warning. Release builds stop instead, so an installer never
/// ships a remote page without its terminal.
fn stage_remote_page_assets() {
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    let mut missing = Vec::new();
    for (package_path, name) in [
        ("@xterm/xterm/lib/xterm.js", "xterm.js"),
        ("@xterm/xterm/css/xterm.css", "xterm.css"),
        (
            "@xterm/addon-unicode11/lib/addon-unicode11.js",
            "addon-unicode11.js",
        ),
    ] {
        let source = manifest_dir.join("../node_modules").join(package_path);
        println!("cargo:rerun-if-changed={}", source.display());
        let body = match std::fs::read(&source) {
            Ok(body) => body,
            Err(_) if release => panic!(
                "node_modules/{package_path} is missing: run `npm ci` in the repository root before building a release"
            ),
            Err(_) => {
                missing.push(package_path);
                stub_asset(name).into_bytes()
            }
        };
        std::fs::write(out_dir.join(name), body).expect("write remote page asset to OUT_DIR");
    }
    if !missing.is_empty() {
        println!(
            "cargo:warning=npm packages are missing ({}): run `npm install` in the repository root and rebuild, or the remote-control page will have no terminal",
            missing.join(", ")
        );
        // Files that show up later with an older mtime (a junction or a copied node_modules) would
        // not trigger a rerun by themselves, so point at a path that never exists: Cargo reruns
        // this script on every build while stubs are in place.
        println!(
            "cargo:rerun-if-changed={}",
            out_dir.join("remote-assets-stubbed").display()
        );
    }
}

fn stub_asset(name: &str) -> String {
    const HINT: &str = "Alethe was built without node_modules: run `npm install` and rebuild to enable the remote terminal.";
    if name.ends_with(".css") {
        format!("/* {HINT} */\n")
    } else {
        format!("console.error({HINT:?});\n")
    }
}
