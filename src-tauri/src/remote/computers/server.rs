//! The two routes another computer reaches: `/api/computers/pair` and `/api/computers/call`. Neither
//! takes a bearer token; what proves who is asking is a box only the right secret could seal.

use std::net::IpAddr;

use serde::Serialize;
use serde_json::{json, Map, Value};

use super::link_box::{Direction, LinkBox, Purpose};
use super::repeats::REQUEST_BYTES;
use super::store::{clean_name, clean_platform, now_iso, LinkedComputer};
use super::{unix_ms, LinkedComputers, GOODBYE, HELLO, LINK_ID_LENGTH, SECRET_LENGTH};
use crate::remote::http::ComputerRequest;
use crate::remote::util::peer_ip;
use crate::remote::RemoteHub;

const CLOCK_TOLERANCE_MS: u64 = 120_000;
const RATE_WINDOW_MS: u64 = 60_000;
const CALLS_PER_MINUTE: usize = 120;
const REPLY_BYTES: usize = 512 * 1024;
const NONCE_BYTES: usize = 128;
const MACHINE_ID_BYTES: usize = 64;

const CLOSED: &str = "Pairing window is closed";
const INVALID_TOKEN: &str = "Invalid pairing token";
pub(super) const OFF: &str = "linked computers are turned off there";
const NOT_LINKED: &str = "This computer is not linked";
const NOT_ALLOWED: &str =
    "that computer does not let linked computers control it: turn it on there, in Computers";

/// Runs what a linked computer asks for. The app implements it; tests fake it.
pub(crate) trait LinkedCalls {
    fn call(&self, link: &str, tool: &str, arguments: &Map<String, Value>)
        -> Result<Value, String>;
    /// A computer was linked or removed by the other side.
    fn changed(&self);
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Answer {
    pub status: u16,
    pub body: String,
}

impl Answer {
    pub(super) fn error(status: u16, message: &str) -> Self {
        Self {
            status,
            body: json!({ "error": message }).to_string(),
        }
    }

    pub(super) fn json(body: &impl Serialize) -> Self {
        match serde_json::to_string(body) {
            Ok(body) => Self { status: 200, body },
            Err(_) => Self::error(500, "Internal error"),
        }
    }

    pub(super) fn sealed(link_box: &LinkBox, message: &Map<String, Value>) -> Self {
        match link_box.seal(message, Direction::Reply) {
            Ok(sealed) => Self {
                status: 200,
                body: json!({ "box": sealed }).to_string(),
            },
            Err(_) => Self::error(500, "Internal error"),
        }
    }
}

impl LinkedComputers {
    /// Answers a POST to one of the two routes; `None` for any other request.
    pub(in crate::remote) fn answer(
        &self,
        request: &ComputerRequest<'_>,
        hub: &RemoteHub,
        calls: &dyn LinkedCalls,
    ) -> Option<Answer> {
        if request.method != "POST" {
            return None;
        }
        if !self.is_active() {
            return Some(Answer::error(403, OFF));
        }
        let (body, address) = (request.body, request.address);
        let answer = match request.path {
            "/api/computers/pair" => self.answer_pair(body, address, hub, calls),
            "/api/computers/call" => self.answer_call(body, address, hub, calls, unix_ms()),
            _ => return None,
        };
        Some(answer.unwrap_or_else(|message| {
            hub.record_auth_failure(address);
            Answer::error(401, message)
        }))
    }

    /// `Err` is what counts as a failed attempt to get in.
    fn answer_pair(
        &self,
        body: &[u8],
        address: &str,
        hub: &RemoteHub,
        calls: &dyn LinkedCalls,
    ) -> Result<Answer, &'static str> {
        let token = hub.open_pairing_token().ok_or(CLOSED)?;
        let link_box = LinkBox::new(&token, Purpose::Pair).map_err(|_| INVALID_TOKEN)?;
        let asked = member(body, "box")
            .and_then(|sealed| link_box.open(&sealed, Direction::Request))
            .ok_or(INVALID_TOKEN)?;
        let machine = string(&asked, "from")
            .filter(|machine| !machine.is_empty() && machine.len() <= MACHINE_ID_BYTES)
            .ok_or(INVALID_TOKEN)?;
        if machine == self.store.machine_id() {
            return Ok(Answer::error(409, "That is this same computer"));
        }
        if !self.store.has_room_for(Some(&machine)) {
            return Ok(Answer::error(409, "Too many computers are linked there"));
        }
        // Whoever comes second with the same token finds the window closed.
        if !hub.consume_pairing_token(&token) {
            return Err(CLOSED);
        }
        hub.clear_auth_failures(address);
        let link = LinkedComputer {
            id: nanoid::nanoid!(LINK_ID_LENGTH),
            name: clean_name(&string(&asked, "name").unwrap_or_default()),
            platform: clean_platform(&string(&asked, "platform").unwrap_or_default()),
            url: told_address(&asked, address),
            secret: nanoid::nanoid!(SECRET_LENGTH),
            linked_at: now_iso(),
            machine_id: machine,
        };
        let mut reply = Map::new();
        reply.insert("id".into(), json!(link.id));
        reply.insert("secret".into(), json!(link.secret));
        reply.insert(
            "computer".into(),
            json!({
                "machineId": self.store.machine_id(),
                "name": self.identity.name,
                "platform": self.identity.platform,
                "url": hub.http_url()
            }),
        );
        if let Err(error) = self.store.add(link) {
            return Ok(Answer::error(500, &error.message));
        }
        hub.touch_activity();
        calls.changed();
        Ok(Answer::sealed(&link_box, &reply))
    }

    pub(super) fn answer_call(
        &self,
        body: &[u8],
        address: &str,
        hub: &RemoteHub,
        calls: &dyn LinkedCalls,
        now: u64,
    ) -> Result<Answer, &'static str> {
        let link = member(body, "id")
            .and_then(|id| self.store.by_id(&id))
            .ok_or(NOT_LINKED)?;
        let link_box = LinkBox::new(&link.secret, Purpose::Call).map_err(|_| NOT_LINKED)?;
        let asked = member(body, "box")
            .and_then(|sealed| link_box.open(&sealed, Direction::Request))
            .ok_or(NOT_LINKED)?;
        hub.clear_auth_failures(address);
        hub.touch_activity();

        let nonce = asked.get("nonce").cloned().unwrap_or(Value::Null);
        let result = self.accept(&asked, &link, now).and_then(|()| {
            if let Some(url) = told_address(&asked, address) {
                // Not worth failing the call over: the next one tries again.
                let _ = self.store.move_to(&link.id, &url);
            }
            self.run(&asked, &link, calls, now)
        });
        let answer = Answer::sealed(&link_box, &reply_to(&nonce, result));
        if answer.body.len() <= REPLY_BYTES {
            return Ok(answer);
        }
        let too_large = Err("the answer is too large to send: ask for less".to_string());
        Ok(Answer::sealed(&link_box, &reply_to(&nonce, too_large)))
    }

    /// The box opened, so the caller has the secret. This refuses one that was recorded and sent
    /// again, sent back to its author, or sent too often.
    fn accept(
        &self,
        asked: &Map<String, Value>,
        link: &LinkedComputer,
        now: u64,
    ) -> Result<(), String> {
        let from = string(asked, "from").unwrap_or_default();
        if from != link.machine_id || from == self.store.machine_id() {
            return Err("that call did not come from the linked computer".to_string());
        }
        let nonce = string(asked, "nonce")
            .filter(|nonce| !nonce.is_empty() && nonce.len() <= NONCE_BYTES)
            .ok_or_else(|| "that call has no nonce".to_string())?;
        let is_recent = asked
            .get("time")
            .and_then(Value::as_f64)
            .is_some_and(|time| (now as f64 - time).abs() <= CLOCK_TOLERANCE_MS as f64);
        if !is_recent {
            return Err("the clocks of the two computers are too far apart".to_string());
        }
        let mut traffic = self
            .traffic
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // A clock ahead by the tolerance makes a call valid for twice that long.
        traffic
            .nonces
            .retain(|_, seen| now.saturating_sub(*seen) <= CLOCK_TOLERANCE_MS * 2);
        if traffic
            .nonces
            .insert(format!("{} {nonce}", link.id), now)
            .is_some()
        {
            return Err("that call was already answered".to_string());
        }
        let recent = traffic.calls.entry(link.id.clone()).or_default();
        recent.retain(|at| now.saturating_sub(*at) < RATE_WINDOW_MS);
        if recent.len() >= CALLS_PER_MINUTE {
            return Err("too many calls to that computer: wait a minute".to_string());
        }
        recent.push(now);
        Ok(())
    }

    fn run(
        &self,
        asked: &Map<String, Value>,
        link: &LinkedComputer,
        calls: &dyn LinkedCalls,
        now: u64,
    ) -> Result<Value, String> {
        let tool = string(asked, "tool").unwrap_or_default();
        match tool.as_str() {
            HELLO => Ok(json!({
                "name": self.identity.name,
                "platform": self.identity.platform,
                "allowsControl": self.is_allowed()
            })),
            GOODBYE => {
                self.store.remove(&link.id).map_err(|error| error.message)?;
                calls.changed();
                Ok(json!({}))
            }
            _ if !self.is_allowed() => Err(NOT_ALLOWED.to_string()),
            _ => {
                let empty = Map::new();
                let arguments = asked
                    .get("arguments")
                    .and_then(Value::as_object)
                    .unwrap_or(&empty);
                let run = || calls.call(&link.id, &tool, arguments);
                match string(asked, "request") {
                    Some(request) if request.len() > REQUEST_BYTES => {
                        Err("that call has too long a request".to_string())
                    }
                    Some(request) => self.repeats.once(&link.id, &request, now, run),
                    None => run(),
                }
            }
        }
    }
}

fn reply_to(nonce: &Value, result: Result<Value, String>) -> Map<String, Value> {
    let mut reply = Map::new();
    reply.insert("nonce".into(), nonce.clone());
    match result {
        Ok(result) => reply.insert("result".into(), result),
        Err(error) => reply.insert("error".into(), json!(error)),
    };
    reply
}

fn member(body: &[u8], key: &str) -> Option<String> {
    let body: Map<String, Value> = serde_json::from_slice(body).ok()?;
    string(&body, key)
}

fn string(object: &Map<String, Value>, key: &str) -> Option<String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn told_address(asked: &Map<String, Value>, peer: &str) -> Option<String> {
    own_address(&string(asked, "url")?, peer_ip(peer)?)
}

/// The address a computer gives for itself, kept only when it is where the request came from: a
/// caller cannot point this app at a third machine.
pub(super) fn own_address(url: &str, peer: IpAddr) -> Option<String> {
    let (address, host) = super::client::base_address(url)?;
    (host.to_canonical() == peer.to_canonical()).then_some(address)
}
