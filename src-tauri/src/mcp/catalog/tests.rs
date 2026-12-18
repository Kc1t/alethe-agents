use super::*;

const PACKAGE_SERVER: &str = r#"{
      "name": "com.pulsemcp/playwright-stealth",
      "description": "Browser automation using Playwright.",
      "version": "0.2.3",
      "repository": { "url": "https://github.com/pulsemcp/mcp-servers", "source": "github" },
      "packages": [
        {
          "registryType": "npm",
          "identifier": "playwright-stealth-mcp-server",
          "version": "0.2.3",
          "runtimeHint": "npx",
          "transport": { "type": "stdio" },
          "runtimeArguments": [ { "value": "-y", "type": "positional" } ],
          "environmentVariables": [
            { "name": "PROXY_PASSWORD", "description": "Proxy password.", "isSecret": true },
            { "name": "HEADLESS", "default": "true" }
          ]
        }
      ]
    }"#;

const REMOTE_SERVER: &str = r#"{
      "name": "com.clauxel.guard/guard-mcp",
      "description": "Selector risk checks.",
      "version": "1.0.0",
      "remotes": [
        {
          "type": "streamable-http",
          "url": "https://guard.example.com/mcp",
          "headers": [ { "name": "Authorization", "description": "Bearer token." } ]
        }
      ]
    }"#;

fn parse(raw: &str) -> McpCatalogEntry {
    let value: Value = serde_json::from_str(raw).expect("fixture");
    entry_from(&value, None).expect("entry")
}

#[test]
fn an_npm_package_becomes_a_runnable_npx_command() {
    let entry = parse(PACKAGE_SERVER);
    assert_eq!(entry.suggested_name, "playwright-stealth");
    assert_eq!(entry.installs.len(), 1);

    let install = &entry.installs[0];
    assert_eq!(install.kind, "stdio");
    assert_eq!(install.command.as_deref(), Some("npx"));
    assert_eq!(
        install.args,
        vec![
            "-y".to_string(),
            "playwright-stealth-mcp-server@0.2.3".to_string()
        ]
    );
}

#[test]
fn a_pypi_package_uses_an_exact_uvx_requirement() {
    let package: Value = serde_json::from_str(
        r#"{
              "registryType":"pypi",
              "identifier":"example-mcp",
              "version":"1.4.2",
              "runtimeHint":"uvx",
              "transport":{"type":"stdio"},
              "packageArguments":[{"value":"--verbose"}]
            }"#,
    )
    .expect("fixture");
    let install = package_install(&package).expect("install");
    assert_eq!(install.command.as_deref(), Some("uvx"));
    assert_eq!(install.args, vec!["example-mcp==1.4.2", "--verbose"]);
}

#[test]
fn package_options_without_a_required_version_are_omitted() {
    for registry_type in ["npm", "pypi"] {
        let package = serde_json::json!({
            "registryType": registry_type,
            "identifier": "example-mcp",
            "transport": { "type": "stdio" }
        });
        assert!(package_install(&package).is_none(), "{registry_type}");
    }
}

#[test]
fn mutable_or_range_package_versions_are_omitted() {
    for (registry_type, version) in [
        ("npm", "latest"),
        ("npm", "^1.2.3"),
        ("npm", "1.2.*"),
        ("pypi", ">=1.2"),
        ("pypi", "1.2.*"),
    ] {
        let package = serde_json::json!({
            "registryType": registry_type,
            "identifier": "example-mcp",
            "version": version,
            "transport": { "type": "stdio" }
        });
        assert!(
            package_install(&package).is_none(),
            "{registry_type}:{version}"
        );
    }
}

#[test]
fn oci_and_nuget_package_options_are_not_exposed() {
    for (registry_type, runtime_hint) in [("oci", "docker"), ("nuget", "dnx")] {
        let package = serde_json::json!({
            "registryType": registry_type,
            "identifier": "example-mcp",
            "version": "1.2.3",
            "runtimeHint": runtime_hint,
            "transport": { "type": "stdio" }
        });
        assert!(package_install(&package).is_none(), "{registry_type}");
    }
}

#[test]
fn environment_hints_carry_the_secret_flag() {
    let install = &parse(PACKAGE_SERVER).installs[0];
    let secret = install
        .env
        .iter()
        .find(|hint| hint.name == "PROXY_PASSWORD")
        .expect("hint");
    assert!(secret.secret);

    let plain = install
        .env
        .iter()
        .find(|hint| hint.name == "HEADLESS")
        .expect("hint");
    assert!(!plain.secret);
    assert_eq!(plain.default.as_deref(), Some("true"));
}

#[test]
fn a_remote_becomes_an_http_option_with_its_headers() {
    let entry = parse(REMOTE_SERVER);
    let install = &entry.installs[0];
    assert_eq!(install.kind, "http");
    assert_eq!(
        install.url.as_deref(),
        Some("https://guard.example.com/mcp")
    );
    assert_eq!(install.headers.len(), 1);
    assert_eq!(install.headers[0].name, "Authorization");
    assert!(install.command.is_none());
}

#[test]
fn a_server_with_no_installable_option_is_dropped() {
    let value: Value = serde_json::from_str(r#"{"name":"x/y","version":"1"}"#).expect("fixture");
    assert!(entry_from(&value, None).is_none());
}

#[test]
fn suggested_names_stay_filename_safe() {
    assert_eq!(
        suggested_name("com.pulsemcp/playwright-stealth"),
        "playwright-stealth"
    );
    assert_eq!(suggested_name("ac.inference.sh/mcp"), "mcp");
    assert_eq!(suggested_name("weird name!!"), "weird-name");
    assert_eq!(suggested_name("///"), "mcp-server");
}

#[test]
fn a_page_keeps_its_cursor_and_skips_unusable_servers() {
    let body: Value = serde_json::from_str(&format!(
        r#"{{"servers":[{{"server":{PACKAGE_SERVER}}},{{"server":{{"name":"x/y"}}}}],
                "metadata":{{"nextCursor":"abc:1.0"}}}}"#
    ))
    .expect("fixture");
    let page = page_from(&body);
    assert_eq!(page.entries.len(), 1);
    assert_eq!(page.next_cursor.as_deref(), Some("abc:1.0"));
    assert!(page.stale_since.is_none());
}

#[cfg(unix)]
#[test]
fn cache_files_are_created_and_tightened_to_owner_only() {
    use std::os::unix::fs::PermissionsExt;

    let dir = std::env::temp_dir().join(format!(
        "alethe-registry-cache-{}-{}",
        std::process::id(),
        crate::agents::provider_common::now_ms()
    ));
    let path = dir.join("nested").join("registry-cache.json");
    write_cache_path(&path, &RegistryCache::default()).expect("create cache");
    assert_eq!(
        fs::metadata(&path).expect("metadata").permissions().mode() & 0o777,
        0o600
    );

    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).expect("loosen fixture");
    let _ = read_cache_path(&path);
    assert_eq!(
        fs::metadata(&path).expect("metadata").permissions().mode() & 0o777,
        0o600
    );
    fs::remove_dir_all(dir).expect("clean fixture");
}
