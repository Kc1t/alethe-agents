use super::*;

/// Copies the current `graph.json` to `.alethe/graph-snapshots/<ts>.json`.
pub(crate) fn graphify_snapshot_inner(
    repo: String,
    project_id: Option<String>,
) -> Result<SnapshotInfo, String> {
    let root = repository_root(&repo)?;
    let source = graph_path(&root);
    if !source.is_file() {
        return Err("graph_not_found".to_string());
    }
    let dir = snapshots_dir(&root);
    std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir_failed:{e}"))?;
    let ts = now_ms();
    let dest = dir.join(format!("{ts}.json"));
    std::fs::copy(&source, &dest).map_err(|e| format!("copy_failed:{e}"))?;
    let size_bytes = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);

    let info = SnapshotInfo {
        id: ts.to_string(),
        path: dest.to_string_lossy().into_owned(),
        created_ms: ts,
        size_bytes,
    };
    emit(
        "GraphSnapshotted",
        project_id,
        serde_json::json!({ "snapshot_id": info.id, "size_bytes": size_bytes }),
    );
    Ok(info)
}

#[tauri::command]
pub async fn graphify_snapshot(
    repo: String,
    project_id: Option<String>,
) -> Result<SnapshotInfo, String> {
    run_blocking("graphify_snapshot", move || {
        graphify_snapshot_inner(repo, project_id)
    })
    .await
}

fn read_snapshots(root: &Path) -> Result<Vec<SnapshotInfo>, String> {
    let dir = snapshots_dir(root);
    let mut result = Vec::new();
    if !dir.is_dir() {
        return Ok(result);
    }
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("read_dir_failed:{e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(created_ms) = stem.parse::<u64>() else {
            continue;
        };
        let size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        result.push(SnapshotInfo {
            id: stem.to_string(),
            path: path.to_string_lossy().into_owned(),
            created_ms,
            size_bytes,
        });
    }
    result.sort_by(|a, b| b.created_ms.cmp(&a.created_ms));
    Ok(result)
}

pub(super) fn graphify_list_snapshots_inner(repo: String) -> Result<Vec<SnapshotInfo>, String> {
    let root = repository_root(&repo)?;
    read_snapshots(&root)
}

#[tauri::command]
pub async fn graphify_list_snapshots(repo: String) -> Result<Vec<SnapshotInfo>, String> {
    run_blocking("graphify_list_snapshots", move || {
        graphify_list_snapshots_inner(repo)
    })
    .await
}

fn id_sets(
    path: &Path,
) -> Result<
    (
        std::collections::HashSet<String>,
        std::collections::HashSet<String>,
    ),
    String,
> {
    let raw = std::fs::read_to_string(path).map_err(|e| format!("read_failed:{e}"))?;
    let value: Value = serde_json::from_str(&raw).map_err(|e| format!("invalid_graph_json:{e}"))?;
    let mut node_ids = std::collections::HashSet::new();
    if let Some(arr) = value.get("nodes").and_then(|v| v.as_array()) {
        for node in arr {
            if let Some(id) = node.get("id").and_then(value_to_id) {
                node_ids.insert(id);
            }
        }
    }
    let mut edge_ids = std::collections::HashSet::new();
    let edges = value
        .get("edges")
        .or_else(|| value.get("links"))
        .and_then(|v| v.as_array());
    if let Some(arr) = edges {
        for edge in arr {
            if let (Some(s), Some(t)) = (
                edge.get("source").and_then(value_to_id),
                edge.get("target").and_then(value_to_id),
            ) {
                edge_ids.insert(format!("{s}->{t}"));
            }
        }
    }
    Ok((node_ids, edge_ids))
}

fn snapshot_file(root: &Path, id: &str) -> Result<PathBuf, String> {
    // permitir path traversal via id forjado.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("invalid_snapshot_id".to_string());
    }
    let path = snapshots_dir(root).join(format!("{id}.json"));
    if !path.is_file() {
        return Err("snapshot_not_found".to_string());
    }
    Ok(path)
}

pub(super) fn graphify_diff_snapshot_inner(
    repo: String,
    base_id: String,
    compare_id: Option<String>,
) -> Result<GraphDiff, String> {
    let root = repository_root(&repo)?;
    let base_path = snapshot_file(&root, &base_id)?;
    let compare_path = match compare_id {
        Some(id) => snapshot_file(&root, &id)?,
        None => graph_path(&root),
    };
    let (base_nodes, base_edges) = id_sets(&base_path)?;
    let (cmp_nodes, cmp_edges) = id_sets(&compare_path)?;
    Ok(GraphDiff {
        nodes_added: cmp_nodes.difference(&base_nodes).count(),
        nodes_removed: base_nodes.difference(&cmp_nodes).count(),
        edges_added: cmp_edges.difference(&base_edges).count(),
        edges_removed: base_edges.difference(&cmp_edges).count(),
    })
}

#[tauri::command]
pub async fn graphify_diff_snapshot(
    repo: String,
    base_id: String,
    compare_id: Option<String>,
) -> Result<GraphDiff, String> {
    run_blocking("graphify_diff_snapshot", move || {
        graphify_diff_snapshot_inner(repo, base_id, compare_id)
    })
    .await
}

/// Restores a snapshot over `graphify-out/graph.json`.
pub(super) fn graphify_rollback_inner(
    repo: String,
    snapshot_id: String,
    project_id: Option<String>,
) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let source = snapshot_file(&root, &snapshot_id)?;
    let dest = graph_path(&root);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir_failed:{e}"))?;
    }
    std::fs::copy(&source, &dest).map_err(|e| format!("copy_failed:{e}"))?;
    emit(
        "GraphUpdated",
        project_id,
        serde_json::json!({ "action": "rollback", "snapshot_id": snapshot_id }),
    );
    Ok(())
}

#[tauri::command]
pub async fn graphify_rollback(
    repo: String,
    snapshot_id: String,
    project_id: Option<String>,
) -> Result<(), String> {
    run_blocking("graphify_rollback", move || {
        graphify_rollback_inner(repo, snapshot_id, project_id)
    })
    .await
}

pub(super) fn graphify_prune_snapshots_inner(
    repo: String,
    keep_last: usize,
    max_age_days: Option<u64>,
    project_id: Option<String>,
) -> Result<usize, String> {
    let root = repository_root(&repo)?;
    let snapshots = read_snapshots(&root)?;
    let now = now_ms();
    let max_age_ms = max_age_days.map(|d| d.saturating_mul(24 * 60 * 60 * 1000));
    let mut removed = 0usize;

    for (index, snap) in snapshots.iter().enumerate() {
        let too_many = index >= keep_last;
        let too_old = max_age_ms
            .map(|age| now.saturating_sub(snap.created_ms) > age)
            .unwrap_or(false);
        if (too_many || too_old) && std::fs::remove_file(&snap.path).is_ok() {
            removed += 1;
        }
    }

    if removed > 0 {
        emit(
            "GraphSnapshotted",
            project_id,
            serde_json::json!({ "action": "prune", "removed": removed }),
        );
    }
    Ok(removed)
}

#[tauri::command]
pub async fn graphify_prune_snapshots(
    repo: String,
    keep_last: usize,
    max_age_days: Option<u64>,
    project_id: Option<String>,
) -> Result<usize, String> {
    run_blocking("graphify_prune_snapshots", move || {
        graphify_prune_snapshots_inner(repo, keep_last, max_age_days, project_id)
    })
    .await
}
