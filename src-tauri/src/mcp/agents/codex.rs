//! Codex's `config.toml`: reading `[mcp_servers.*]` tables and editing them with `toml_edit`.

use toml_edit::{
    value, Array, DocumentMut, InlineTable, Item, Table, TableLike, Value as TomlValue,
};

use super::toml_error;
use crate::mcp::model::{EnvEntry, EnvMap, McpServer, McpTimeouts, McpTransport};

pub(super) fn parse_codex(raw: &str) -> Result<Vec<McpServer>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let doc = raw
        .parse::<DocumentMut>()
        .map_err(|error| toml_error(raw, error.span()))?;
    let Some(table) = doc.get("mcp_servers").and_then(Item::as_table_like) else {
        return Ok(Vec::new());
    };
    let mut out: Vec<McpServer> = table
        .iter()
        .filter_map(|(name, item)| item.as_table_like().map(|entry| codex_server(name, entry)))
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub(super) fn codex_server(name: &str, entry: &dyn TableLike) -> McpServer {
    let url = entry.get("url").and_then(Item::as_str);
    let transport = match url {
        Some(url) => McpTransport::Http {
            url: url.to_string(),
            headers: EnvMap::new(),
        },
        None => McpTransport::Stdio {
            command: entry
                .get("command")
                .and_then(Item::as_str)
                .unwrap_or_default()
                .to_string(),
            args: toml_string_array(entry.get("args")),
            cwd: entry.get("cwd").and_then(Item::as_str).map(str::to_string),
        },
    };

    let mut env = EnvMap::new();
    if let Some(table) = entry.get("env").and_then(Item::as_table_like) {
        for (key, item) in table.iter() {
            if let Some(text) = item.as_str() {
                env.insert(key.to_string(), EnvEntry::literal(text));
            }
        }
    }
    for var in toml_string_array(entry.get("env_vars")) {
        let slot = env.entry(var.clone()).or_default();
        slot.passthrough_from = Some(var);
    }

    McpServer {
        name: name.to_string(),
        transport,
        env,
        enabled: entry.get("enabled").and_then(Item::as_bool).unwrap_or(true),
        timeouts: McpTimeouts {
            startup_secs: toml_secs(entry.get("startup_timeout_sec")),
            tool_secs: toml_secs(entry.get("tool_timeout_sec")),
        },
        bearer_token_env_var: entry
            .get("bearer_token_env_var")
            .and_then(Item::as_str)
            .map(str::to_string),
    }
}

pub(super) fn toml_string_array(item: Option<&Item>) -> Vec<String> {
    item.and_then(Item::as_array)
        .map(|array| {
            array
                .iter()
                .filter_map(|value| value.as_str())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn toml_secs(item: Option<&Item>) -> Option<u32> {
    let item = item?;
    if let Some(int) = item.as_integer() {
        return u32::try_from(int).ok();
    }
    let float = item.as_float()?;
    if float.is_finite() && float >= 0.0 {
        Some(float.round() as u32)
    } else {
        None
    }
}

pub(super) fn parse_doc(raw: &str) -> Result<DocumentMut, String> {
    raw.parse::<DocumentMut>()
        .map_err(|error| toml_error(raw, error.span()))
}

pub(super) fn codex_upsert(raw: &str, server: &McpServer) -> Result<String, String> {
    let mut doc = parse_doc(raw)?;
    // Only a table this call creates is made implicit. Forcing it on an existing explicit
    // `[mcp_servers]` header makes toml_edit stop emitting it, taking any comment above it.
    if doc.get("mcp_servers").is_none() {
        let mut parent = Table::new();
        parent.set_implicit(true);
        doc.insert("mcp_servers", Item::Table(parent));
    }
    let parent = doc
        .get_mut("mcp_servers")
        .and_then(Item::as_table_mut)
        .ok_or_else(|| "unparsable:mcp_servers".to_string())?;

    if parent.get(&server.name).and_then(Item::as_table).is_none() {
        parent.insert(&server.name, Item::Table(Table::new()));
    }
    let entry = parent
        .get_mut(&server.name)
        .and_then(Item::as_table_mut)
        .ok_or_else(|| "unparsable:server_entry".to_string())?;

    for key in [
        "command",
        "args",
        "cwd",
        "url",
        "bearer_token_env_var",
        "startup_timeout_sec",
        "tool_timeout_sec",
    ] {
        entry.remove(key);
    }

    match &server.transport {
        McpTransport::Stdio { command, args, cwd } => {
            entry["command"] = value(command.as_str());
            if !args.is_empty() {
                let mut array = Array::new();
                for arg in args {
                    array.push(arg.as_str());
                }
                entry["args"] = value(array);
            }
            if let Some(cwd) = cwd {
                entry["cwd"] = value(cwd.as_str());
            }
        }
        McpTransport::Http { url, .. } | McpTransport::Sse { url, .. } => {
            entry["url"] = value(url.as_str());
        }
    }

    if let Some(var) = &server.bearer_token_env_var {
        entry["bearer_token_env_var"] = value(var.as_str());
    }
    if let Some(secs) = server.timeouts.startup_secs {
        entry["startup_timeout_sec"] = value(i64::from(secs));
    }
    if let Some(secs) = server.timeouts.tool_secs {
        entry["tool_timeout_sec"] = value(i64::from(secs));
    }
    if server.enabled {
        entry.remove("enabled");
    } else {
        entry["enabled"] = value(false);
    }
    codex_set_env(entry, &server.env);

    Ok(doc.to_string())
}

/// Keeps whichever container the file already used for `env`, so a hand-written
/// `[mcp_servers.x.env]` section is not flattened into an inline table.
pub(super) fn codex_set_env(entry: &mut Table, env: &EnvMap) {
    let literals: Vec<(&String, &String)> = env
        .iter()
        .filter_map(|(key, item)| item.literal.as_ref().map(|literal| (key, literal)))
        .collect();
    let passthrough: Vec<&String> = env
        .values()
        .filter_map(|item| item.passthrough_from.as_ref())
        .collect();

    if literals.is_empty() {
        entry.remove("env");
    } else if matches!(entry.get("env"), Some(Item::Table(_))) {
        let mut table = Table::new();
        for (key, literal) in &literals {
            table[key.as_str()] = value(literal.as_str());
        }
        entry["env"] = Item::Table(table);
    } else {
        let mut inline = InlineTable::new();
        for (key, literal) in &literals {
            inline.insert(key.as_str(), TomlValue::from(literal.as_str()));
        }
        entry["env"] = Item::Value(TomlValue::InlineTable(inline));
    }

    if passthrough.is_empty() {
        entry.remove("env_vars");
    } else {
        let mut array = Array::new();
        for name in passthrough {
            array.push(name.as_str());
        }
        entry["env_vars"] = value(array);
    }
}

pub(super) fn codex_remove(raw: &str, name: &str) -> Result<String, String> {
    let mut doc = parse_doc(raw)?;
    let Some(parent) = doc.get_mut("mcp_servers").and_then(Item::as_table_mut) else {
        return Err("not_found".to_string());
    };
    if parent.remove(name).is_none() {
        return Err("not_found".to_string());
    }
    Ok(doc.to_string())
}

pub(super) fn codex_set_enabled(raw: &str, name: &str, on: bool) -> Result<String, String> {
    let mut doc = parse_doc(raw)?;
    let Some(entry) = doc
        .get_mut("mcp_servers")
        .and_then(Item::as_table_mut)
        .and_then(|parent| parent.get_mut(name))
        .and_then(Item::as_table_like_mut)
    else {
        return Err("not_found".to_string());
    };
    entry.insert("enabled", value(on));
    Ok(doc.to_string())
}
