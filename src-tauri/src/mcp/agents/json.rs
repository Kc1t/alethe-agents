//! The JSON config shapes (Claude, Cursor, Antigravity, OpenCode): reading entries and rewriting
//! one server while every other key keeps its place.

use serde_json::{Map, Value};

use super::{json_error, resolve_project_key, McpSource};
use crate::mcp::model::{EnvEntry, EnvMap, McpServer, McpSourceKind, McpTimeouts, McpTransport};

pub(super) fn json_servers_map<'a>(
    value: &'a Value,
    root_key: &str,
    source: &McpSource,
) -> Option<&'a Map<String, Value>> {
    match (source.kind, source.project_key.as_deref()) {
        (McpSourceKind::Local, Some(wanted)) => {
            let projects = value.get("projects").and_then(Value::as_object)?;
            let key = resolve_project_key(projects, wanted)?;
            projects.get(&key)?.get(root_key).and_then(Value::as_object)
        }
        _ => value.get(root_key).and_then(Value::as_object),
    }
}

pub(super) fn parse_json_servers(
    raw: &str,
    root_key: &str,
    interpolate: bool,
    source: &McpSource,
) -> Result<Vec<McpServer>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let value: Value = serde_json::from_str(trimmed).map_err(json_error)?;
    let Some(map) = json_servers_map(&value, root_key, source) else {
        return Ok(Vec::new());
    };
    let mut out: Vec<McpServer> = map
        .iter()
        .filter_map(|(name, entry)| {
            entry
                .as_object()
                .map(|obj| json_server(name, obj, interpolate))
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub(super) fn parse_opencode(raw: &str) -> Result<Vec<McpServer>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let value: Value = serde_json::from_str(trimmed).map_err(json_error)?;
    let Some(map) = value.get("mcp").and_then(Value::as_object) else {
        return Ok(Vec::new());
    };
    let mut out: Vec<McpServer> = map
        .iter()
        .filter_map(|(name, entry)| entry.as_object().map(|obj| opencode_server(name, obj)))
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub(super) fn opencode_server(name: &str, obj: &Map<String, Value>) -> McpServer {
    let declared = obj.get("type").and_then(Value::as_str).unwrap_or("");
    let url = obj.get("url").and_then(Value::as_str);
    let headers = json_env(obj.get("headers"), true);
    let transport = match (declared, url) {
        ("remote", Some(url)) | (_, Some(url)) => McpTransport::Http {
            url: url.to_string(),
            headers,
        },
        _ => {
            let parts = json_string_array(obj.get("command"));
            let (command, args) = parts
                .split_first()
                .map(|(head, tail)| (head.clone(), tail.to_vec()))
                .unwrap_or_default();
            McpTransport::Stdio {
                command,
                args,
                cwd: obj.get("cwd").and_then(Value::as_str).map(str::to_string),
            }
        }
    };
    McpServer {
        name: name.to_string(),
        transport,
        env: json_env(obj.get("environment"), true),
        enabled: obj.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    }
}

pub(super) fn json_server(name: &str, obj: &Map<String, Value>, interpolate: bool) -> McpServer {
    let declared = obj.get("type").and_then(Value::as_str).unwrap_or("");
    let url = obj.get("url").and_then(Value::as_str);
    let headers = json_env(obj.get("headers"), interpolate);
    let transport = match (declared, url) {
        ("sse", Some(url)) => McpTransport::Sse {
            url: url.to_string(),
            headers,
        },
        (_, Some(url)) => McpTransport::Http {
            url: url.to_string(),
            headers,
        },
        _ => McpTransport::Stdio {
            command: obj
                .get("command")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            args: json_string_array(obj.get("args")),
            cwd: obj.get("cwd").and_then(Value::as_str).map(str::to_string),
        },
    };
    McpServer {
        name: name.to_string(),
        transport,
        env: json_env(obj.get("env"), interpolate),
        enabled: !obj
            .get("disabled")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    }
}

pub(super) fn json_string_array(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn json_env(value: Option<&Value>, interpolate: bool) -> EnvMap {
    let Some(map) = value.and_then(Value::as_object) else {
        return EnvMap::new();
    };
    map.iter()
        .filter_map(|(key, raw)| {
            raw.as_str()
                .map(|text| (key.clone(), env_entry(text, interpolate)))
        })
        .collect()
}

/// OpenCode late-binds a host variable with `{env:NAME}`; everywhere else the value is literal.
pub(super) fn env_entry(raw: &str, interpolate: bool) -> EnvEntry {
    if interpolate {
        if let Some(inner) = raw
            .strip_prefix("{env:")
            .and_then(|rest| rest.strip_suffix('}'))
        {
            let name = inner.trim();
            if !name.is_empty() {
                return EnvEntry::passthrough(name);
            }
        }
    }
    EnvEntry::literal(raw)
}

pub(super) fn json_root(raw: &str) -> Result<Value, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    let value: Value = serde_json::from_str(trimmed).map_err(json_error)?;
    if value.is_object() {
        Ok(value)
    } else {
        Err("unparsable:json root is not an object".to_string())
    }
}

pub(super) fn json_render(value: &Value) -> String {
    let mut out = serde_json::to_string_pretty(value).unwrap_or_default();
    out.push('\n');
    out
}

pub(super) fn json_env_value(entry: &EnvEntry, interpolate: bool) -> Option<Value> {
    if let Some(from) = &entry.passthrough_from {
        if interpolate {
            return Some(Value::String(format!("{{env:{from}}}")));
        }
    }
    entry
        .literal
        .as_ref()
        .map(|text| Value::String(text.clone()))
}

pub(super) fn json_env_object(env: &EnvMap, interpolate: bool) -> Option<Value> {
    let mut out = Map::new();
    for (key, entry) in env {
        if let Some(value) = json_env_value(entry, interpolate) {
            out.insert(key.clone(), value);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(Value::Object(out))
    }
}

pub(super) fn servers_container_mut<'a>(
    root: &'a mut Value,
    root_key: &str,
    source: &McpSource,
    create: bool,
) -> Result<Option<&'a mut Map<String, Value>>, String> {
    let object = root
        .as_object_mut()
        .ok_or_else(|| "unparsable:json root is not an object".to_string())?;

    let holder = match (source.kind, source.project_key.as_deref()) {
        (McpSourceKind::Local, Some(wanted)) => {
            if !object
                .get("projects")
                .map(Value::is_object)
                .unwrap_or(false)
            {
                if !create {
                    return Ok(None);
                }
                object.insert("projects".to_string(), Value::Object(Map::new()));
            }
            let projects = object
                .get_mut("projects")
                .and_then(Value::as_object_mut)
                .ok_or_else(|| "unparsable:projects".to_string())?;
            let key = match resolve_project_key(projects, wanted) {
                Some(key) => key,
                None => {
                    if !create {
                        return Ok(None);
                    }
                    let key = wanted.replace('\\', "/");
                    projects.insert(key.clone(), Value::Object(Map::new()));
                    key
                }
            };
            projects
                .get_mut(&key)
                .and_then(Value::as_object_mut)
                .ok_or_else(|| "unparsable:project_entry".to_string())?
        }
        _ => object,
    };

    if !holder.get(root_key).map(Value::is_object).unwrap_or(false) {
        if !create {
            return Ok(None);
        }
        holder.insert(root_key.to_string(), Value::Object(Map::new()));
    }
    Ok(holder.get_mut(root_key).and_then(Value::as_object_mut))
}

/// Rewrites only the keys this adapter owns, so anything the user hand-added to the
/// entry survives the round-trip.
pub(super) fn json_upsert(
    raw: &str,
    root_key: &str,
    managed: &[&str],
    opencode: bool,
    source: &McpSource,
    server: &McpServer,
) -> Result<String, String> {
    let mut root = json_root(raw)?;
    let servers = servers_container_mut(&mut root, root_key, source, true)?
        .ok_or_else(|| format!("unparsable:{root_key}"))?;

    let mut entry = servers
        .get(&server.name)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    // shift_remove, not remove: with serde_json's preserve_order feature `remove` is
    // `swap_remove`, which would shuffle the user's hand-added keys on every write.
    for key in managed {
        entry.shift_remove(*key);
    }

    let env_key = if opencode { "environment" } else { "env" };
    if let Some(env) = json_env_object(&server.env, opencode) {
        entry.insert(env_key.to_string(), env);
    }

    match &server.transport {
        McpTransport::Stdio { command, args, cwd } => {
            if opencode {
                let mut parts = vec![Value::String(command.clone())];
                parts.extend(args.iter().map(|arg| Value::String(arg.clone())));
                entry.insert("type".to_string(), Value::String("local".to_string()));
                entry.insert("command".to_string(), Value::Array(parts));
            } else {
                entry.insert("type".to_string(), Value::String("stdio".to_string()));
                entry.insert("command".to_string(), Value::String(command.clone()));
                if !args.is_empty() {
                    entry.insert(
                        "args".to_string(),
                        Value::Array(args.iter().map(|arg| Value::String(arg.clone())).collect()),
                    );
                }
            }
            if let Some(cwd) = cwd {
                entry.insert("cwd".to_string(), Value::String(cwd.clone()));
            }
        }
        McpTransport::Http { url, headers } | McpTransport::Sse { url, headers } => {
            let kind = if opencode {
                "remote"
            } else if matches!(server.transport, McpTransport::Sse { .. }) {
                "sse"
            } else {
                "http"
            };
            entry.insert("type".to_string(), Value::String(kind.to_string()));
            entry.insert("url".to_string(), Value::String(url.clone()));
            if let Some(headers) = json_env_object(headers, opencode) {
                entry.insert("headers".to_string(), headers);
            }
        }
    }

    if opencode {
        entry.insert("enabled".to_string(), Value::Bool(server.enabled));
    } else if !server.enabled {
        entry.insert("disabled".to_string(), Value::Bool(true));
    }

    servers.insert(server.name.clone(), Value::Object(entry));
    Ok(json_render(&root))
}

pub(super) fn json_remove(
    raw: &str,
    root_key: &str,
    source: &McpSource,
    name: &str,
) -> Result<String, String> {
    let mut root = json_root(raw)?;
    let Some(servers) = servers_container_mut(&mut root, root_key, source, false)? else {
        return Err("not_found".to_string());
    };
    if servers.shift_remove(name).is_none() {
        return Err("not_found".to_string());
    }
    Ok(json_render(&root))
}

pub(super) fn json_set_enabled(
    raw: &str,
    root_key: &str,
    name: &str,
    on: bool,
) -> Result<String, String> {
    let mut root = json_root(raw)?;
    let Some(entry) = root
        .get_mut(root_key)
        .and_then(Value::as_object_mut)
        .and_then(|servers| servers.get_mut(name))
        .and_then(Value::as_object_mut)
    else {
        return Err("not_found".to_string());
    };
    entry.insert("enabled".to_string(), Value::Bool(on));
    Ok(json_render(&root))
}
