use super::*;

fn snapshot(id: &str) -> RuntimeSnapshot {
    RuntimeSnapshot {
        sampled_at_ms: 1_000_000,
        memory: MemoryStats {
            total_mb: 1600.0,
            app_mb: 40.0,
            webview_mb: 300.0,
            ptys_mb: 1260.0,
            process_count: 12,
            system_total_mb: 16384.0,
            system_available_mb: 8192.0,
        },
        private_commit_mb: 1700.0,
        effective_total_mb: 1700.0,
        ptys: vec![PtyResourceStats {
            id: id.to_string(),
            root_pid: Some(1),
            command: Some("claude".to_string()),
            cwd: None,
            process_count: 2,
            working_set_mb: 400.0,
            private_commit_mb: 450.0,
            effective_memory_mb: 450.0,
            processes: Vec::new(),
        }],
        pressure: PressureState {
            level: "normal",
            spawn_blocked: false,
            automatic: false,
            candidate_count: 0,
            last_suspended_id: None,
        },
    }
}

#[test]
fn a_sample_measures_this_process_and_its_children() {
    let sessions: crate::pty::PtySessions = std::sync::Arc::new(Mutex::new(HashMap::new()));
    let snapshot = ResourceSupervisor::default().collect(&sessions);
    assert!(snapshot.memory.process_count >= 1);
    assert!(snapshot.private_commit_mb > 0.0);
    assert!(snapshot.ptys.is_empty());
}

#[test]
fn manual_mode_never_terminates_a_session() {
    let policy = ResourcePolicy::default();
    assert_eq!(policy.mode, "manual", "manual is the shipped default");
    for level in ["normal", "warning", "critical"] {
        assert!(
            !may_suspend(level, &policy),
            "at {level} pressure manual mode must warn, never kill"
        );
    }
}

#[test]
fn opting_in_allows_termination_only_when_critical() {
    let policy = ResourcePolicy {
        mode: "smart-lru".to_string(),
        ..ResourcePolicy::default()
    };
    assert!(!may_suspend("normal", &policy));
    assert!(!may_suspend("warning", &policy));
    assert!(may_suspend("critical", &policy));
}

fn meta(id: &str) -> PtyRuntimeMeta {
    PtyRuntimeMeta {
        id: id.to_string(),
        kind: "agent".to_string(),
        status: "waiting".to_string(),
        visible: false,
        focused: false,
        protected: false,
        last_io_at_ms: 1,
        spawned_at_ms: 1,
        last_used_at_ms: 1,
        reported_at_ms: 1_000_000,
    }
}

#[test]
fn working_or_visible_agents_are_never_candidates() {
    let policy = ResourcePolicy::default();
    let mut metas = HashMap::from([("a".to_string(), meta("a"))]);
    metas.get_mut("a").unwrap().status = "working".to_string();
    assert!(eligible_candidates(&snapshot("a"), &metas, &policy, 1_000_000).is_empty());
    let meta = metas.get_mut("a").unwrap();
    meta.status = "waiting".to_string();
    meta.visible = true;
    assert!(eligible_candidates(&snapshot("a"), &metas, &policy, 1_000_000).is_empty());
}

#[test]
fn idle_hidden_agent_becomes_candidate() {
    let policy = ResourcePolicy::default();
    let metas = HashMap::from([("a".to_string(), meta("a"))]);
    assert_eq!(
        eligible_candidates(&snapshot("a"), &metas, &policy, 1_000_000),
        vec!["a".to_string()]
    );
}

#[test]
fn orchestrator_shell_ptys_are_never_candidates() {
    let policy = ResourcePolicy::default();
    let mut shell = meta("orchestrator-shell-01");
    shell.kind = "shell".to_string();
    shell.reported_at_ms = 2_000_000;
    let metas = HashMap::from([("orchestrator-shell-01".to_string(), shell)]);
    assert!(eligible_candidates(
        &snapshot("orchestrator-shell-01"),
        &metas,
        &policy,
        2_000_000,
    )
    .is_empty());
}

#[test]
fn spawn_grace_protects_new_runtimes() {
    let policy = ResourcePolicy::default();
    let mut fresh = meta("a");
    fresh.spawned_at_ms = 999_999;
    let metas = HashMap::from([("a".to_string(), fresh)]);
    assert!(eligible_candidates(&snapshot("a"), &metas, &policy, 1_000_000).is_empty());
}

#[test]
fn idle_shells_are_recommended_before_agents() {
    let policy = ResourcePolicy::default();
    let mut sample = snapshot("agent");
    let mut shell_stats = sample.ptys[0].clone();
    shell_stats.id = "shell".to_string();
    sample.ptys.push(shell_stats);
    let mut shell = meta("shell");
    shell.kind = "shell".to_string();
    shell.reported_at_ms = 2_000_000;
    let mut agent = meta("agent");
    agent.reported_at_ms = 2_000_000;
    let metas = HashMap::from([("agent".to_string(), agent), ("shell".to_string(), shell)]);
    assert_eq!(
        eligible_candidates(&sample, &metas, &policy, 2_000_000),
        vec!["shell".to_string(), "agent".to_string()]
    );
}

#[test]
fn pressure_uses_available_system_memory_not_app_usage() {
    let sample = snapshot("a");
    assert_eq!(pressure_level(&sample.memory, "normal"), "normal");
}

#[test]
fn pressure_warns_only_when_windows_memory_is_low() {
    let mut sample = snapshot("a");
    sample.memory.system_available_mb = 1200.0;
    assert_eq!(pressure_level(&sample.memory, "normal"), "warning");
    sample.memory.system_available_mb = 600.0;
    assert_eq!(pressure_level(&sample.memory, "normal"), "critical");
}

#[test]
fn candidate_selection_handles_thousands_of_idle_runtimes() {
    const RUNTIME_COUNT: usize = 5_000;
    let policy = ResourcePolicy::default();
    let mut sample = snapshot("seed");
    sample.ptys.clear();
    let mut metas = HashMap::with_capacity(RUNTIME_COUNT);

    for index in 0..RUNTIME_COUNT {
        let id = if index % 2 == 0 {
            format!("shell-{index}")
        } else {
            format!("agent-{index}")
        };
        let mut runtime_meta = meta(&id);
        runtime_meta.reported_at_ms = 2_000_000;
        runtime_meta.kind = if index % 2 == 0 {
            "shell".to_string()
        } else {
            "agent".to_string()
        };
        let mut stats = snapshot(&id).ptys.remove(0);
        stats.id = id.clone();
        stats.effective_memory_mb = 100.0 + (index % 100) as f64;
        sample.ptys.push(stats);
        metas.insert(id, runtime_meta);
    }

    let candidates = eligible_candidates(&sample, &metas, &policy, 2_000_000);

    assert_eq!(candidates.len(), RUNTIME_COUNT);
    assert!(candidates[..RUNTIME_COUNT / 2]
        .iter()
        .all(|id| id.starts_with("shell-")));
    assert!(candidates[RUNTIME_COUNT / 2..]
        .iter()
        .all(|id| id.starts_with("agent-")));
}
