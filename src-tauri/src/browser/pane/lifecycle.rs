use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Value};
use tokio::sync::broadcast::{self, error::RecvError};

use super::{device_metrics_params, PaneAttachment};
use crate::browser::cdp::{CdpClient, CdpEvent};

type Panes = Mutex<HashMap<String, PaneAttachment>>;

pub(super) async fn prepare_opened_tab(
    client: &CdpClient,
    target_id: &str,
    width: u32,
    height: u32,
) -> Result<String, String> {
    let prepared = configure_opened_tab(client, target_id, width, height).await;
    if prepared.is_err() {
        let _ = close_target(client, target_id).await;
    }
    prepared
}

async fn configure_opened_tab(
    client: &CdpClient,
    target_id: &str,
    width: u32,
    height: u32,
) -> Result<String, String> {
    let session_id = client.attach(target_id).await?;
    client
        .call("Page.enable", Value::Null, Some(&session_id))
        .await?;
    fit_viewport(client, &session_id, width, height).await?;
    Ok(session_id)
}

pub(super) fn record_opened(
    panes: &Panes,
    pane_id: String,
    target_id: &str,
    session_id: &str,
) -> Result<Option<PaneAttachment>, String> {
    let pane = PaneAttachment {
        target_id: target_id.to_string(),
        session_id: session_id.to_string(),
        owned_target: Some(target_id.to_string()),
    };
    record(panes, pane_id, pane).map(|(_, replaced)| replaced)
}

pub(super) async fn watch_target(
    client: &CdpClient,
    panes: &Panes,
    pane_id: String,
    target_id: String,
    width: u32,
    height: u32,
) -> Result<String, String> {
    let session_id = attach_watched_tab(client, &target_id).await?;
    let pane = PaneAttachment {
        target_id,
        session_id: session_id.clone(),
        owned_target: None,
    };
    let (owns_target, replaced) = match record(panes, pane_id, pane) {
        Ok(recorded) => recorded,
        Err(error) => {
            detach(client, &session_id).await;
            return Err(error);
        }
    };
    if let Some(previous) = replaced {
        stop_watching(client, &previous).await;
    }
    // Resizing an agent's tab would change what its own automation sees, so only the pane's own is.
    if owns_target {
        let _ = fit_viewport(client, &session_id, width, height).await;
    }
    Ok(session_id)
}

fn record(
    panes: &Panes,
    pane_id: String,
    mut pane: PaneAttachment,
) -> Result<(bool, Option<PaneAttachment>), String> {
    let mut panes = panes
        .lock()
        .map_err(|_| "browser pane lock poisoned".to_string())?;
    if pane.owned_target.is_none() {
        pane.owned_target = panes
            .get(&pane_id)
            .and_then(|previous| previous.owned_target.clone());
    }
    let owns_target = pane.owned_target.as_deref() == Some(pane.target_id.as_str());
    Ok((owns_target, panes.insert(pane_id, pane)))
}

pub(super) fn forget_closed_target(panes: &Panes, target_id: &str) {
    if let Ok(mut panes) = panes.lock() {
        panes.retain(|_, pane| {
            pane.target_id != target_id
                || pane
                    .owned_target
                    .as_deref()
                    .is_some_and(|owned| owned != target_id)
        });
    }
}

async fn attach_watched_tab(client: &CdpClient, target_id: &str) -> Result<String, String> {
    let session_id = client.attach(target_id).await?;
    if let Err(error) = client
        .call("Page.enable", Value::Null, Some(&session_id))
        .await
    {
        detach(client, &session_id).await;
        return Err(error);
    }
    Ok(session_id)
}

async fn fit_viewport(
    client: &CdpClient,
    session_id: &str,
    width: u32,
    height: u32,
) -> Result<(), String> {
    client
        .call(
            "Emulation.setDeviceMetricsOverride",
            device_metrics_params(width, height),
            Some(session_id),
        )
        .await
        .map(|_| ())
}

pub(super) async fn stop_watching(client: &CdpClient, pane: &PaneAttachment) {
    let _ = client
        .call("Page.stopScreencast", Value::Null, Some(&pane.session_id))
        .await;
    detach(client, &pane.session_id).await;
}

// Closing a tab ends every session attached to it, so only a failed close leaves one to detach.
pub(super) async fn release(client: &CdpClient, pane: &PaneAttachment) {
    if let Some(owned) = &pane.owned_target {
        let closed = close_target(client, owned).await.is_ok();
        if closed && *owned == pane.target_id {
            return;
        }
    }
    stop_watching(client, pane).await;
}

pub(super) async fn next_event(events: &mut broadcast::Receiver<CdpEvent>) -> Option<CdpEvent> {
    loop {
        match events.recv().await {
            Ok(event) => return Some(event),
            Err(RecvError::Lagged(_)) => continue,
            Err(RecvError::Closed) => return None,
        }
    }
}

async fn detach(client: &CdpClient, session_id: &str) {
    let _ = client
        .call(
            "Target.detachFromTarget",
            json!({ "sessionId": session_id }),
            None,
        )
        .await;
}

async fn close_target(client: &CdpClient, target_id: &str) -> Result<(), String> {
    client
        .call("Target.closeTarget", json!({ "targetId": target_id }), None)
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use futures_util::{SinkExt, StreamExt};
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::Message;

    use super::*;

    type Calls = Arc<Mutex<Vec<(String, Value)>>>;

    async fn fake_browser(refused: &'static [&'static str]) -> (Arc<CdpClient>, Calls) {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let address = listener.local_addr().expect("address");
        let calls: Calls = Arc::default();
        let recorded = Arc::clone(&calls);
        tokio::spawn(async move {
            let (stream, _) = listener.accept().await.expect("accept");
            let mut socket = tokio_tungstenite::accept_async(stream)
                .await
                .expect("handshake");
            while let Some(Ok(Message::Text(text))) = socket.next().await {
                let request: Value = serde_json::from_str(&text).expect("request json");
                let method = request["method"].as_str().unwrap_or_default().to_string();
                let params = request["params"].clone();
                recorded
                    .lock()
                    .expect("calls")
                    .push((method.clone(), params.clone()));
                let reply = if refused.contains(&method.as_str()) {
                    json!({ "id": request["id"], "error": { "code": -32000, "message": "refused" } })
                } else if method == "Target.attachToTarget" {
                    let session = format!("S-{}", params["targetId"].as_str().unwrap_or("?"));
                    json!({ "id": request["id"], "result": { "sessionId": session } })
                } else {
                    json!({ "id": request["id"], "result": {} })
                };
                if socket
                    .send(Message::Text(reply.to_string().into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });
        let client = CdpClient::connect(&format!("ws://{address}"))
            .await
            .expect("connect");
        (client, calls)
    }

    fn methods(calls: &Calls) -> Vec<String> {
        calls
            .lock()
            .expect("calls")
            .iter()
            .map(|(method, _)| method.clone())
            .collect()
    }

    fn params(calls: &Calls, index: usize) -> Value {
        calls.lock().expect("calls")[index].1.clone()
    }

    fn pane(target_id: &str, owned_target: Option<&str>) -> PaneAttachment {
        PaneAttachment {
            target_id: target_id.to_string(),
            session_id: format!("S-{target_id}"),
            owned_target: owned_target.map(str::to_string),
        }
    }

    fn panes_with(pane_id: &str, attachment: PaneAttachment) -> Panes {
        Mutex::new(HashMap::from([(pane_id.to_string(), attachment)]))
    }

    #[tokio::test]
    async fn a_watched_tab_is_detached_and_left_open() {
        let (client, calls) = fake_browser(&[]).await;
        release(&client, &pane("T1", None)).await;
        assert_eq!(
            methods(&calls),
            ["Page.stopScreencast", "Target.detachFromTarget"]
        );
        assert_eq!(params(&calls, 1)["sessionId"], "S-T1");
    }

    #[tokio::test]
    async fn an_owned_tab_is_closed_without_a_separate_detach() {
        let (client, calls) = fake_browser(&[]).await;
        release(&client, &pane("T1", Some("T1"))).await;
        assert_eq!(methods(&calls), ["Target.closeTarget"]);
    }

    #[tokio::test]
    async fn an_owned_tab_that_refuses_to_close_is_still_detached() {
        let (client, calls) = fake_browser(&["Target.closeTarget"]).await;
        release(&client, &pane("T1", Some("T1"))).await;
        assert_eq!(
            methods(&calls),
            [
                "Target.closeTarget",
                "Page.stopScreencast",
                "Target.detachFromTarget"
            ]
        );
    }

    #[tokio::test]
    async fn a_pane_showing_another_tab_still_closes_its_own() {
        let (client, calls) = fake_browser(&[]).await;
        release(&client, &pane("AGENT", Some("OWN"))).await;
        assert_eq!(
            methods(&calls),
            [
                "Target.closeTarget",
                "Page.stopScreencast",
                "Target.detachFromTarget"
            ]
        );
        assert_eq!(params(&calls, 0)["targetId"], "OWN");
        assert_eq!(params(&calls, 2)["sessionId"], "S-AGENT");
    }

    #[tokio::test]
    async fn a_new_tab_that_fails_to_set_up_is_closed() {
        let (client, calls) = fake_browser(&["Emulation.setDeviceMetricsOverride"]).await;
        assert!(prepare_opened_tab(&client, "T1", 800, 600).await.is_err());
        assert_eq!(
            methods(&calls).last().map(String::as_str),
            Some("Target.closeTarget")
        );
    }

    #[tokio::test]
    async fn a_watched_tab_that_fails_to_enable_is_detached() {
        let (client, calls) = fake_browser(&["Page.enable"]).await;
        let panes = Panes::default();
        let watched = watch_target(&client, &panes, "p".into(), "T1".into(), 800, 600).await;
        assert!(watched.is_err());
        assert_eq!(
            methods(&calls),
            [
                "Target.attachToTarget",
                "Page.enable",
                "Target.detachFromTarget"
            ]
        );
        assert!(panes.lock().expect("panes").is_empty());
    }

    #[tokio::test]
    async fn switching_tabs_keeps_the_pane_owning_the_tab_it_opened() {
        let (client, calls) = fake_browser(&[]).await;
        let panes = panes_with("p", pane("OWN", Some("OWN")));

        watch_target(&client, &panes, "p".into(), "AGENT".into(), 800, 600)
            .await
            .expect("watch the agent tab");
        assert_eq!(
            methods(&calls),
            [
                "Target.attachToTarget",
                "Page.enable",
                "Page.stopScreencast",
                "Target.detachFromTarget"
            ],
            "an agent's viewport is left alone"
        );
        let watching = panes.lock().expect("panes")["p"].clone();
        assert_eq!(watching.target_id, "AGENT");
        assert_eq!(watching.owned_target.as_deref(), Some("OWN"));

        calls.lock().expect("calls").clear();
        watch_target(&client, &panes, "p".into(), "OWN".into(), 640, 480)
            .await
            .expect("switch back");
        assert_eq!(
            methods(&calls).last().map(String::as_str),
            Some("Emulation.setDeviceMetricsOverride"),
            "the pane's own tab is sized to the pane again"
        );
        assert_eq!(params(&calls, 4)["width"], 640);
    }

    #[test]
    fn a_pane_whose_watched_tab_closed_is_kept_while_it_still_owns_one() {
        let panes = panes_with("owner", pane("AGENT", Some("OWN")));
        panes
            .lock()
            .expect("panes")
            .insert("viewer".to_string(), pane("AGENT", None));
        panes
            .lock()
            .expect("panes")
            .insert("self".to_string(), pane("OWN", Some("OWN")));

        forget_closed_target(&panes, "AGENT");
        let remaining = panes.lock().expect("panes");
        assert!(remaining.contains_key("owner"));
        assert!(!remaining.contains_key("viewer"));
        assert!(remaining.contains_key("self"));
    }

    #[tokio::test]
    async fn the_event_stream_survives_falling_behind() {
        let (sender, mut events) = broadcast::channel(1);
        for method in ["first", "second", "latest"] {
            sender
                .send(CdpEvent {
                    method: method.to_string(),
                    params: Value::Null,
                    session_id: None,
                })
                .expect("send");
        }
        let event = next_event(&mut events)
            .await
            .expect("an event after the lag");
        assert_eq!(event.method, "latest");
        drop(sender);
        assert!(next_event(&mut events).await.is_none());
    }
}
