use super::{idle_expired, RemoteHub};
use std::cell::Cell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;

#[test]
fn activation_reports_enabled_only_with_both_ports() {
    let hub = RemoteHub::new();
    assert!(!hub.info().enabled);

    let generation = hub.activate(9340, 9341);
    let info = hub.info();

    assert!(info.enabled);
    assert_eq!(generation, hub.generation.load(Ordering::SeqCst));
    assert!(info
        .http_url
        .as_deref()
        .is_some_and(|url| url.ends_with(":9340")));
    assert!(info
        .ws_url
        .as_deref()
        .is_some_and(|url| url.ends_with(":9341")));
}

#[test]
fn backend_defaults_to_read_only() {
    assert!(RemoteHub::new().is_read_only());
}

#[test]
fn newer_control_requests_supersede_older_requests() {
    let hub = RemoteHub::new();

    hub.record_control_request(20);
    hub.record_control_request(19);

    assert!(hub.control_request_is_current(20));
    assert!(!hub.control_request_is_current(19));
}

#[test]
fn shutdown_waits_for_an_authorized_write_and_blocks_later_writes() {
    let hub = Arc::new(RemoteHub::new());
    let generation = hub.activate(9340, 9341);
    hub.open_pairing_window();
    let token = hub.pairing_token.lock().expect("pairing token").clone();
    let (session_id, _) = hub
        .pair(&token, "Phone".into(), "127.0.0.1:1".into())
        .expect("pairing should succeed");
    let (write_started_tx, write_started_rx) = mpsc::channel();
    let (finish_write_tx, finish_write_rx) = mpsc::channel::<()>();
    let writer_hub = Arc::clone(&hub);
    let writer = thread::spawn(move || {
        writer_hub.with_active_session(generation, session_id, || {
            write_started_tx.send(()).expect("announce write");
            finish_write_rx.recv().expect("finish write");
            Ok(())
        })
    });

    write_started_rx.recv().expect("write should start");
    let (shutdown_finished_tx, shutdown_finished_rx) = mpsc::channel();
    let shutdown_hub = Arc::clone(&hub);
    let shutdown = thread::spawn(move || {
        let _lifecycle = shutdown_hub.lock_lifecycle().expect("lifecycle lock");
        shutdown_hub.shutdown();
        shutdown_finished_tx.send(()).expect("announce shutdown");
    });

    assert!(shutdown_finished_rx
        .recv_timeout(Duration::from_millis(50))
        .is_err());
    finish_write_tx.send(()).expect("release write");
    assert!(writer.join().expect("writer thread").expect("write result"));
    shutdown_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("shutdown should finish");
    shutdown.join().expect("shutdown thread");

    let wrote_after_shutdown = AtomicBool::new(false);
    assert!(!hub
        .with_active_session(generation, session_id, || {
            wrote_after_shutdown.store(true, Ordering::SeqCst);
            Ok(())
        })
        .expect("authorization check"));
    assert!(!wrote_after_shutdown.load(Ordering::SeqCst));
}

#[test]
fn shutdown_clears_ports_pairing_and_sessions() {
    let hub = RemoteHub::new();
    let generation = hub.activate(9340, 9341);
    hub.open_pairing_window();
    let pairing_token = hub.pairing_token.lock().expect("pairing token").clone();
    let (_, session_token) = hub
        .pair(&pairing_token, "Phone".into(), "127.0.0.1:5000".into())
        .expect("device should pair");

    hub.shutdown();
    let info = hub.info();

    assert!(!info.enabled);
    assert!(hub.generation.load(Ordering::SeqCst) > generation);
    assert_eq!(hub.http_port.load(Ordering::SeqCst), 0);
    assert_eq!(hub.ws_port.load(Ordering::SeqCst), 0);
    assert!(info.http_url.is_none());
    assert!(info.ws_url.is_none());
    assert!(!info.pairing_open);
    assert!(hub.session_id_for(&session_token).is_none());
}

#[test]
fn a_stale_generation_cannot_shut_down_a_newer_run() {
    let hub = RemoteHub::new();
    let stale = hub.activate(9340, 9341);
    hub.shutdown();
    let live = hub.activate(9342, 9343);

    assert!(!hub.fail_generation(stale));
    assert!(hub.is_active(live));

    assert!(hub.fail_generation(live));
    assert!(!hub.enabled());
    assert_eq!(hub.http_port.load(Ordering::SeqCst), 0);
    assert_eq!(hub.ws_port.load(Ordering::SeqCst), 0);
}

#[test]
fn publish_does_not_build_payload_without_subscribers() {
    let hub = RemoteHub::new();
    let payload_built = Cell::new(false);

    hub.publish("pty-1", || {
        payload_built.set(true);
        serde_json::json!({ "type": "test" })
    });

    assert!(!payload_built.get());
}

#[test]
fn inactive_hub_reports_no_connected_devices() {
    let hub = RemoteHub::new();

    assert_eq!(hub.connected_device_count(), 0);
}

#[test]
fn pairing_is_closed_until_a_window_is_opened() {
    let hub = RemoteHub::new();

    assert_eq!(hub.pairing_remaining(), 0);
    assert!(hub.pairing_url().is_none());
    assert!(hub
        .pair("anything", "Phone".into(), "127.0.0.1:1".into())
        .is_err());
}

#[test]
fn pairing_rejects_an_unknown_token_while_open() {
    let hub = RemoteHub::new();
    hub.running.store(true, Ordering::SeqCst);
    hub.open_pairing_window();

    assert!(hub
        .pair("wrong-token", "Phone".into(), "127.0.0.1:1".into())
        .is_err());
}

#[test]
fn pairing_issues_a_session_token_and_closes_the_window() {
    let hub = RemoteHub::new();
    hub.running.store(true, Ordering::SeqCst);
    hub.open_pairing_window();
    let token = hub.pairing_token.lock().expect("pairing token").clone();

    let (id, session_token) = hub
        .pair(&token, "Phone".into(), "127.0.0.1:1".into())
        .expect("pairing should succeed");

    assert_eq!(hub.session_id_for(&session_token), Some(id));
    assert_eq!(hub.pairing_remaining(), 0);
    assert!(hub.session_id_for("not-a-session").is_none());
}

#[test]
fn pairing_honours_the_device_limit() {
    let hub = RemoteHub::new();
    hub.running.store(true, Ordering::SeqCst);
    hub.open_pairing_window();
    let token = hub.pairing_token.lock().expect("pairing token").clone();
    hub.pair(&token, "Phone".into(), "127.0.0.1:1".into())
        .expect("first device pairs");

    hub.open_pairing_window();
    let token = hub.pairing_token.lock().expect("pairing token").clone();

    assert!(hub
        .pair(&token, "Tablet".into(), "127.0.0.1:2".into())
        .is_err());
}

#[test]
fn revoking_a_device_invalidates_its_session_token() {
    let hub = RemoteHub::new();
    hub.running.store(true, Ordering::SeqCst);
    hub.open_pairing_window();
    let token = hub.pairing_token.lock().expect("pairing token").clone();
    let (id, session_token) = hub
        .pair(&token, "Phone".into(), "127.0.0.1:1".into())
        .expect("pairing should succeed");

    hub.revoke_device(id);

    assert!(hub.session_id_for(&session_token).is_none());
}

#[test]
fn repeated_failures_lock_an_address_out() {
    let hub = RemoteHub::new();
    let address = "192.168.0.44:5100";

    for _ in 0..super::AUTH_FAILURE_LIMIT {
        hub.record_auth_failure(address);
    }

    assert!(hub.auth_blocked(address));
    hub.clear_auth_failures(address);
    assert!(!hub.auth_blocked(address));
}

#[test]
fn qr_svg_is_cached_by_pairing_url() {
    let hub = RemoteHub::new();
    let url = "http://127.0.0.1:9340/?pair=test";

    let first = hub.qr_svg(url).expect("QR code should render");
    let second = hub.qr_svg(url).expect("cached QR code should exist");

    assert_eq!(first, second);
    assert_eq!(
        hub.qr_cache.lock().expect("cache lock").as_ref().unwrap().0,
        url
    );
}

#[test]
fn tailscale_mode_without_a_detected_ip_fails_closed_to_an_unbindable_host() {
    // Only meaningful where Tailscale is absent (CI). A dev machine with a
    // live tailnet legitimately resolves a 100.x address here.
    if super::super::util::tailscale_ip().is_some() {
        return;
    }
    let hub = RemoteHub::new();
    hub.set_use_tailscale(true);

    hub.refresh_host();

    // No real Tailscale install in CI, so detection returns `None` and
    // `host()` must resolve to something `bind_listener` cannot parse —
    // never the LAN address or `0.0.0.0`.
    assert!(hub.host().parse::<std::net::IpAddr>().is_err());
}

#[test]
fn lan_mode_still_resolves_a_real_bindable_host() {
    let hub = RemoteHub::new();

    hub.refresh_host();

    assert!(hub.host().parse::<std::net::IpAddr>().is_ok());
}

#[test]
fn message_rate_limit_blocks_a_burst_past_the_cap() {
    let hub = RemoteHub::new();

    let mut allowed = 0;
    for _ in 0..(super::MESSAGE_RATE_LIMIT + 5) {
        if hub.allow_message(1) {
            allowed += 1;
        }
    }

    assert_eq!(allowed, super::MESSAGE_RATE_LIMIT);
}

#[test]
fn message_rate_limit_is_tracked_per_session() {
    let hub = RemoteHub::new();

    for _ in 0..super::MESSAGE_RATE_LIMIT {
        assert!(hub.allow_message(1));
    }
    assert!(!hub.allow_message(1));

    assert!(hub.allow_message(2));
}

#[test]
fn idle_expired_only_trips_past_a_positive_threshold() {
    assert!(!idle_expired(100, 100, 0));
    assert!(!idle_expired(100, 99, 10));
    assert!(idle_expired(110, 100, 10));
    assert!(idle_expired(200, 100, 10));
}

#[test]
fn hub_is_idle_only_once_the_threshold_elapses_with_nobody_connected() {
    let hub = RemoteHub::new();

    assert!(!hub.is_idle(0));
    assert!(!hub.is_idle(3600));
}

#[test]
fn the_listeners_follow_the_computer_to_the_address_it_has_now() {
    use super::{is_better_than, is_left_behind};
    let own = |host: &str| ["192.0.2.7", "127.0.0.1"].contains(&host);
    assert!(!is_left_behind("192.0.2.7", own));
    assert!(is_left_behind("192.0.2.9", own));
    // It opened before the network was up.
    assert!(is_left_behind("127.0.0.1", own));
    assert!(is_better_than("127.0.0.1", "192.0.2.7", own));
    assert!(!is_better_than("192.0.2.9", "127.0.0.1", own));
    assert!(!is_better_than("127.0.0.1", "127.0.0.1", own));
}
