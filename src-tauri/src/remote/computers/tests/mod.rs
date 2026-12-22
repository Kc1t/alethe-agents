//! Two computers in one process: each a store, a hub and a way to run calls, talking over the same
//! routes and boxes the app uses.

mod boxes;
mod calls;
mod client;
mod interop;
mod pairing;
mod presence;
mod store;

use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::link_box::{Direction, LinkBox, Purpose};
use super::server::Answer;
use super::{unix_ms, Client, Identity, LinkedCalls, LinkedComputer, LinkedComputers};
use crate::remote::http::{answer_computer, read_request, ComputerRequest};
use crate::remote::RemoteHub;

const HERE: &str = "127.0.0.1:50000";
const PORT: u16 = 9340;
const SOCKET_TIMEOUT: Duration = Duration::from_secs(10);

/// Records what was asked instead of touching an app.
#[derive(Default)]
struct FakeCalls {
    asked: Mutex<Vec<(String, String, Value)>>,
    changes: AtomicUsize,
    reply: Mutex<Option<Result<Value, String>>>,
}

impl LinkedCalls for FakeCalls {
    fn call(
        &self,
        link: &str,
        tool: &str,
        arguments: &Map<String, Value>,
    ) -> Result<Value, String> {
        self.asked
            .lock()
            .expect("asked")
            .push((link.into(), tool.into(), json!(arguments)));
        let reply = self.reply.lock().expect("reply").clone();
        reply.unwrap_or_else(|| Ok(json!({ "ran": tool })))
    }

    fn changed(&self) {
        self.changes.fetch_add(1, Ordering::SeqCst);
    }
}

/// One computer, with a folder of its own that goes away with it.
pub(super) struct Computer {
    pub(super) linked: Arc<LinkedComputers>,
    hub: Arc<RemoteHub>,
    calls: Arc<FakeCalls>,
    folder: PathBuf,
    open: Arc<AtomicBool>,
}

impl Computer {
    pub(super) fn new(name: &str) -> Self {
        let folder = std::env::temp_dir().join(format!("alethe-link-{}", nanoid::nanoid!(12)));
        let linked = LinkedComputers::new(Identity {
            name: name.to_string(),
            platform: "linux",
        });
        linked
            .store
            .open(&folder.join("computers.json"))
            .expect("store");
        linked.set_active(true);
        let hub = RemoteHub::new();
        hub.set_host("127.0.0.1");
        hub.activate(PORT, PORT + 1);
        Self {
            linked: Arc::new(linked),
            hub: Arc::new(hub),
            calls: Arc::default(),
            folder,
            open: Arc::new(AtomicBool::new(true)),
        }
    }

    fn post(&self, path: &str, body: &Value, address: &str) -> Answer {
        let body = body.to_string();
        let request = ComputerRequest {
            method: "POST",
            path,
            body: body.as_bytes(),
            address,
        };
        self.linked
            .answer(&request, &self.hub, &*self.calls)
            .expect("a route")
    }

    /// Serves the two routes on a real socket, the way the app's listener does.
    pub(super) fn serve(&self) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("address").port();
        self.hub.activate(port, port);
        let (linked, hub) = (Arc::clone(&self.linked), Arc::clone(&self.hub));
        let (calls, open) = (Arc::clone(&self.calls), Arc::clone(&self.open));
        thread::spawn(move || {
            for stream in listener.incoming() {
                if !open.load(Ordering::SeqCst) {
                    break;
                }
                let mut stream = stream.expect("stream");
                let _ = stream.set_read_timeout(Some(SOCKET_TIMEOUT));
                let address = stream.peer_addr().expect("peer").to_string();
                let Ok((head, body)) = read_request(&mut stream) else {
                    continue;
                };
                let mut first = head.split_whitespace();
                let request = ComputerRequest {
                    method: first.next().unwrap_or_default(),
                    path: first.next().unwrap_or_default(),
                    body: &body,
                    address: &address,
                };
                let _ = answer_computer(&mut stream, &request, &hub, &linked, &*calls);
            }
        });
        format!("http://127.0.0.1:{port}")
    }

    fn pairing_link(&self) -> String {
        self.hub.open_pairing_window();
        self.hub.pairing_url().expect("pairing link")
    }

    fn client(&self) -> Client {
        Client::new(Arc::clone(&self.linked), self.hub.http_url())
    }

    fn asked(&self) -> Vec<(String, String, Value)> {
        self.calls.asked.lock().expect("asked").clone()
    }
}

impl Drop for Computer {
    fn drop(&mut self) {
        self.open.store(false, Ordering::SeqCst);
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

pub(super) fn wait<T>(work: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(work)
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().expect("object").clone()
}

fn error_of(answer: &Answer) -> String {
    let body: Value = serde_json::from_str(&answer.body).expect("json");
    body["error"].as_str().unwrap_or_default().to_string()
}

fn open_reply(answer: &Answer, secret: &str, purpose: Purpose) -> Map<String, Value> {
    let body: Value = serde_json::from_str(&answer.body).expect("json");
    LinkBox::new(secret, purpose)
        .expect("key")
        .open(body["box"].as_str().expect("box"), Direction::Reply)
        .expect("a reply sealed for the caller")
}

/// A computer linked by hand, so a test starts where pairing already happened.
pub(super) fn link_to(computer: &Computer, id: &str, machine: &str) -> LinkedComputer {
    let link = LinkedComputer {
        id: id.to_string(),
        name: format!("Name of {machine}"),
        platform: "macos".to_string(),
        url: None,
        secret: format!("secret-of-{id}"),
        linked_at: super::store::now_iso(),
        machine_id: machine.to_string(),
    };
    computer.linked.store.add(link.clone()).expect("link");
    link
}
