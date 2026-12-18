use super::*;

fn mouse(kind: &str) -> MouseInput {
    MouseInput {
        kind: kind.to_string(),
        x: 10.0,
        y: 20.0,
        button: Some("left".to_string()),
        click_count: Some(1),
        delta_x: None,
        delta_y: None,
        modifiers: None,
    }
}

#[test]
fn a_blank_tab_navigating_somewhere_real_is_the_common_case() {
    // An agent attaching over CDP navigates the blank tab that is already there instead of
    // opening a new one, so the page arrives as a change to an existing target.
    let params = json!({
        "targetInfo": { "targetId": "T5", "type": "page", "url": "http://localhost:8787/x", "title": "X" }
    });
    let page = opened_page_from(&params).expect("a navigated tab is still a page to offer");
    assert_eq!(page.target_id, "T5");
    assert_eq!(page.url, "http://localhost:8787/x");
}

#[test]
fn a_page_an_agent_opened_is_offered() {
    let page = opened_page_from(&json!({
        "targetInfo": { "targetId": "T9", "type": "page", "url": "https://a.test/x", "title": "Alfa" }
    }))
    .expect("page");
    assert_eq!(page.target_id, "T9");
    assert_eq!(page.url, "https://a.test/x");
    assert_eq!(page.title, "Alfa");
}

#[test]
fn nothing_worth_looking_at_is_offered() {
    // A blank tab has nothing to show, and only a page can be rendered at all.
    assert!(opened_page_from(&json!({
        "targetInfo": { "targetId": "T1", "type": "page", "url": "about:blank" }
    }))
    .is_none());
    assert!(opened_page_from(&json!({
        "targetInfo": { "targetId": "T2", "type": "page", "url": "" }
    }))
    .is_none());
    assert!(opened_page_from(&json!({
        "targetInfo": { "targetId": "T3", "type": "service_worker", "url": "https://a.test" }
    }))
    .is_none());
    assert!(opened_page_from(&json!({})).is_none());
}

#[test]
fn a_page_without_a_title_is_still_offered() {
    let page = opened_page_from(&json!({
        "targetInfo": { "targetId": "T4", "type": "page", "url": "https://a.test" }
    }))
    .expect("page");
    assert_eq!(page.title, "", "a missing title must not drop the offer");
}

#[test]
fn a_frame_event_is_addressed_to_one_pane() {
    assert_eq!(frame_event_name("pane-7"), "browser-cdp://frame/pane-7");
}

#[test]
fn a_frame_carries_the_page_size_it_was_captured_at() {
    let params = json!({
        "data": "BASE64",
        "metadata": {
            "deviceWidth": 800.0,
            "deviceHeight": 600.0,
            "offsetTop": 12.0,
            "pageScaleFactor": 2.0
        }
    });
    let payload = frame_payload_from(&params).expect("payload");
    assert_eq!(payload.data, "BASE64");
    assert_eq!(payload.device_width, 800.0);
    assert_eq!(payload.device_height, 600.0);
    assert_eq!(payload.offset_top, 12.0);
    assert_eq!(payload.page_scale_factor, 2.0);
}

#[test]
fn a_frame_without_metadata_still_paints() {
    let payload = frame_payload_from(&json!({ "data": "X" })).expect("payload");
    assert_eq!(
        payload.page_scale_factor, 1.0,
        "a missing scale must fall back to 1, never to 0"
    );
}

#[test]
fn a_frame_without_image_data_is_rejected() {
    assert!(frame_payload_from(&json!({ "metadata": {} })).is_none());
}

#[test]
fn the_ack_id_is_read_from_the_frame() {
    assert_eq!(ack_id_from(&json!({ "sessionId": 42 })), Some(42));
    assert_eq!(ack_id_from(&json!({})), None);
}

#[test]
fn only_known_mouse_events_reach_the_browser() {
    for kind in MOUSE_KINDS {
        assert!(mouse_params(&mouse(kind)).is_ok(), "{kind} must be allowed");
    }
    let error = mouse_params(&mouse("dragStart")).unwrap_err();
    assert_eq!(error, "unsupported_mouse_event:dragStart");
}

#[test]
fn an_unknown_button_is_refused_rather_than_forwarded() {
    let mut input = mouse("mousePressed");
    input.button = Some("elbow".to_string());
    assert_eq!(
        mouse_params(&input).unwrap_err(),
        "unsupported_mouse_button:elbow"
    );
}

#[test]
fn wheel_deltas_are_sent_only_for_wheel_events() {
    let mut wheel = mouse("mouseWheel");
    wheel.delta_y = Some(-120.0);
    let params = mouse_params(&wheel).expect("wheel");
    assert_eq!(params["deltaY"], -120.0);
    assert_eq!(params["deltaX"], 0.0);

    let click = mouse_params(&mouse("mousePressed")).expect("click");
    assert!(
        click.get("deltaY").is_none(),
        "a click must not carry scroll deltas"
    );
}

#[test]
fn a_key_event_carries_both_virtual_key_codes() {
    let input = KeyInput {
        kind: "keyDown".to_string(),
        key: Some("a".to_string()),
        code: Some("KeyA".to_string()),
        text: Some("a".to_string()),
        windows_virtual_key_code: Some(65),
        modifiers: Some(0),
    };
    let params = key_params(&input).expect("key");
    assert_eq!(params["windowsVirtualKeyCode"], 65);
    assert_eq!(
        params["nativeVirtualKeyCode"], 65,
        "Chromium needs the native code too or the key does nothing"
    );
    assert_eq!(params["text"], "a");
}

#[test]
fn only_known_key_events_reach_the_browser() {
    let input = KeyInput {
        kind: "keyPress".to_string(),
        key: None,
        code: None,
        text: None,
        windows_virtual_key_code: None,
        modifiers: None,
    };
    assert_eq!(
        key_params(&input).unwrap_err(),
        "unsupported_key_event:keyPress"
    );
}

#[test]
fn the_viewport_never_collapses_to_zero() {
    let params = device_metrics_params(0, 0);
    assert_eq!(params["width"], 1);
    assert_eq!(params["height"], 1);
    let cast = screencast_params(0, 0);
    assert_eq!(cast["maxWidth"], 1);
    assert_eq!(cast["maxHeight"], 1);
}

/// Needs a real browser and the lab page, so it stays out of the default run:
/// `ALETHE_CDP_ENDPOINT=http://127.0.0.1:PORT cargo test --lib browser_pane -- --ignored`
#[tokio::test]
#[ignore]
async fn a_click_sent_to_the_pane_reaches_the_page() {
    use crate::browser::cdp::{browser_ws_url, CdpClient};

    let endpoint =
        std::env::var("ALETHE_CDP_ENDPOINT").expect("set ALETHE_CDP_ENDPOINT to a running browser");
    let page = std::env::var("ALETHE_LAB_URL").expect("set ALETHE_LAB_URL to the lab page");

    let ws = browser_ws_url(&endpoint).await.expect("ws url");
    let client = CdpClient::connect(&ws).await.expect("connect");

    // Reproduces the real failure: with other tabs already open the new one is in the
    // background, where Chromium reports it hidden and stops rendering it entirely.
    for _ in 0..3 {
        let _ = client
            .call("Target.createTarget", json!({ "url": "about:blank" }), None)
            .await;
    }

    let created = client
        .call("Target.createTarget", json!({ "url": page }), None)
        .await
        .expect("create target");
    let target_id = created["targetId"].as_str().expect("targetId").to_string();
    let session = client.attach(&target_id).await.expect("attach");

    for _ in 0..3 {
        let _ = client
            .call("Target.createTarget", json!({ "url": "about:blank" }), None)
            .await;
    }
    bring_to_front(&client, &session).await;

    client
        .call("Page.enable", Value::Null, Some(&session))
        .await
        .expect("page enable");
    client
        .call(
            "Emulation.setDeviceMetricsOverride",
            device_metrics_params(800, 600),
            Some(&session),
        )
        .await
        .expect("device metrics");

    let mut frames = client.subscribe();
    client
        .call(
            "Page.startScreencast",
            screencast_params(800, 600),
            Some(&session),
        )
        .await
        .expect("start screencast");

    let frame = tokio::time::timeout(std::time::Duration::from_secs(15), async {
        loop {
            match frames.recv().await {
                Ok(event)
                    if event.method == "Page.screencastFrame"
                        && event.session_id.as_deref() == Some(session.as_str()) =>
                {
                    return event
                }
                Ok(_) => continue,
                Err(error) => panic!("event stream ended: {error}"),
            }
        }
    })
    .await
    .expect("a frame must arrive");

    let payload = frame_payload_from(&frame.params).expect("payload");
    assert!(!payload.data.is_empty(), "the frame must carry image data");
    assert_eq!(
        payload.device_width, 800.0,
        "the emulated viewport must match the pane it was opened for"
    );
    let ack = ack_id_from(&frame.params).expect("ack id");
    client
        .call(
            "Page.screencastFrameAck",
            json!({ "sessionId": ack }),
            Some(&session),
        )
        .await
        .expect("ack");

    let spot = client
        .call(
            "Runtime.evaluate",
            json!({
                "expression": "(() => { const r = document.querySelector('#increment').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
                "returnByValue": true
            }),
            Some(&session),
        )
        .await
        .expect("locate the button");
    let point = &spot["result"]["value"];
    let x = point["x"].as_f64().expect("x");
    let y = point["y"].as_f64().expect("y");

    for kind in ["mousePressed", "mouseReleased"] {
        let input = MouseInput {
            kind: kind.to_string(),
            x,
            y,
            button: Some("left".to_string()),
            click_count: Some(1),
            delta_x: None,
            delta_y: None,
            modifiers: None,
        };
        client
            .call(
                "Input.dispatchMouseEvent",
                mouse_params(&input).expect("mouse params"),
                Some(&session),
            )
            .await
            .expect("dispatch");
    }

    let count = client
        .call(
            "Runtime.evaluate",
            json!({
                "expression": "document.querySelector('#count').textContent",
                "returnByValue": true
            }),
            Some(&session),
        )
        .await
        .expect("read the counter");
    assert_eq!(
        count["result"]["value"], "1",
        "the click has to land on the page, not merely be accepted by the protocol"
    );

    let _ = client
        .call("Target.closeTarget", json!({ "targetId": target_id }), None)
        .await;
}

#[test]
fn history_navigation_stops_at_both_ends() {
    let history = json!({
        "currentIndex": 1,
        "entries": [{ "id": 10 }, { "id": 11 }, { "id": 12 }]
    });
    assert_eq!(history_entry_at(&history, -1), Some(10));
    assert_eq!(history_entry_at(&history, 1), Some(12));

    let first = json!({ "currentIndex": 0, "entries": [{ "id": 10 }] });
    assert_eq!(
        history_entry_at(&first, -1),
        None,
        "there is nothing before the first entry"
    );
    assert_eq!(history_entry_at(&first, 1), None);
}
