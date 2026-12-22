//! Calling a linked computer, and linking one from the pairing link it shows.

use std::net::IpAddr;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use super::link_box::{Direction, LinkBox, Purpose};
use super::store::{clean_name, now_iso, LinkedComputer};
use super::{unix_ms, LinkError, LinkErrorKind, LinkedComputers, CHANGING_TOOLS, GOODBYE, HELLO};
use crate::remote::MAX_BODY;

pub(crate) const CALL_TIMEOUT: Duration = Duration::from_secs(40);
/// One try at a call. The other side keeps the answer, so a later try gets it.
const TRY_TIMEOUT: Duration = Duration::from_secs(20);
const RETRY_PAUSE: Duration = Duration::from_secs(1);
const HELLO_TIMEOUT: Duration = Duration::from_secs(4);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const NONCE_LENGTH: usize = 24;
/// Twice what the other side may send, so a longer answer is an error and not an endless read.
const LONGEST_ANSWER: usize = 1024 * 1024;

type Asked = Map<String, Value>;

#[derive(Clone)]
pub(crate) struct Client {
    linked: Arc<LinkedComputers>,
    /// Where this computer answers, while its own remote control is on.
    own_url: Option<String>,
}

/// One request: where, to whom, and with which key.
struct Post<'a> {
    url: String,
    name: &'a str,
    link_box: LinkBox,
    link: Option<&'a str>,
    timeout: Duration,
}

impl Client {
    pub(crate) fn new(linked: Arc<LinkedComputers>, own_url: Option<String>) -> Self {
        Self { linked, own_url }
    }

    /// Links the computer that shows this pairing link. Only the person here starts this.
    pub(crate) async fn link(&self, text: &str) -> Result<LinkedComputer, LinkError> {
        let (address, token) = pairing_link(text)?;
        if self.own_url.as_deref() == Some(address.as_str()) {
            return Err(LinkError::new(
                LinkErrorKind::OwnLink,
                "that link is this same computer's",
            ));
        }
        let store = &self.linked.store;
        let is_known = store
            .computers()
            .iter()
            .any(|computer| computer.url.as_deref() == Some(address.as_str()));
        if !store.has_room_for(None) && !is_known {
            return Err(LinkError::new(
                LinkErrorKind::LimitReached,
                format!(
                    "at most {} computers can be linked",
                    super::store::MAX_COMPUTERS
                ),
            ));
        }
        let mut asked = Asked::new();
        asked.insert("from".into(), json!(store.machine_id()));
        asked.insert("name".into(), json!(self.linked.identity.name));
        asked.insert("platform".into(), json!(self.linked.identity.platform));
        asked.insert("url".into(), json!(self.own_url));
        let post = Post {
            url: format!("{address}/api/computers/pair"),
            name: &address,
            link_box: link_box(&token, Purpose::Pair)?,
            link: None,
            timeout: CALL_TIMEOUT,
        };
        let answer = Value::Object(self.post(post, &asked).await?);
        let field = |value: &Value| value.as_str().map(ToOwned::to_owned);
        let other = &answer["computer"];
        let (Some(id), Some(secret), Some(machine_id)) = (
            field(&answer["id"]),
            field(&answer["secret"]),
            field(&other["machineId"]),
        ) else {
            return Err(LinkError::new(
                LinkErrorKind::Unsupported,
                "the Alethe there answered something this version does not know",
            ));
        };
        let computer = LinkedComputer {
            id,
            name: clean_name(&field(&other["name"]).unwrap_or_default()),
            platform: field(&other["platform"]).unwrap_or_default(),
            url: Some(address.clone()),
            secret,
            linked_at: now_iso(),
            machine_id,
        };
        self.keep(computer.clone()).await?;
        Ok(computer)
    }

    /// Stores a link the other side already keeps, telling it when this one could not.
    pub(super) async fn keep(&self, computer: LinkedComputer) -> Result<(), LinkError> {
        let Err(error) = self.linked.store.add(computer.clone()) else {
            return Ok(());
        };
        let _ = self
            .ask(&computer, GOODBYE, &Asked::new(), None, HELLO_TIMEOUT)
            .await;
        Err(error)
    }

    pub(crate) async fn call(
        &self,
        computer: &LinkedComputer,
        tool: &str,
        arguments: &Asked,
    ) -> Result<Value, LinkError> {
        self.call_within(computer, tool, arguments, CALL_TIMEOUT, TRY_TIMEOUT)
            .await
    }

    /// Tries again while the call may have arrived and only its answer was lost. Nothing runs twice:
    /// every try carries the same `request`.
    pub(super) async fn call_within(
        &self,
        computer: &LinkedComputer,
        tool: &str,
        arguments: &Asked,
        limit: Duration,
        one_try: Duration,
    ) -> Result<Value, LinkError> {
        let changes = CHANGING_TOOLS.contains(&tool);
        let request = changes.then(|| nanoid::nanoid!(NONCE_LENGTH));
        let deadline = Instant::now() + limit;
        let mut has_arrived = false;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let answer = self
                .ask(
                    computer,
                    tool,
                    arguments,
                    request.as_deref(),
                    left.min(one_try),
                )
                .await;
            let Err(error) = answer else {
                return answer;
            };
            has_arrived |= error.kind == LinkErrorKind::Unanswered;
            let is_lost =
                [LinkErrorKind::Unanswered, LinkErrorKind::Unreachable].contains(&error.kind);
            if !is_lost || !has_arrived {
                return Err(error);
            }
            if Instant::now() + RETRY_PAUSE >= deadline {
                return Err(if changes {
                    may_have_run(&computer.name)
                } else {
                    error
                });
            }
            tokio::time::sleep(RETRY_PAUSE).await;
        }
    }

    /// Whether it lets this computer control it. An `Unreachable` one is off; any other error is
    /// what it answered instead.
    pub(crate) async fn allows_control(
        &self,
        computer: &LinkedComputer,
    ) -> Result<bool, LinkError> {
        let reply = self
            .ask(computer, HELLO, &Asked::new(), None, HELLO_TIMEOUT)
            .await?;
        Ok(reply["allowsControl"].as_bool().unwrap_or(false))
    }

    /// Removes the link here at once, then tells the other side if it can be reached.
    pub(crate) async fn remove(&self, id: &str) -> Result<(), LinkError> {
        let Some(computer) = self.linked.store.by_id(id) else {
            return Ok(());
        };
        self.linked.store.remove(id)?;
        let _ = self
            .ask(&computer, GOODBYE, &Asked::new(), None, HELLO_TIMEOUT)
            .await;
        Ok(())
    }

    async fn ask(
        &self,
        computer: &LinkedComputer,
        tool: &str,
        arguments: &Asked,
        request: Option<&str>,
        timeout: Duration,
    ) -> Result<Value, LinkError> {
        let address = computer.url.as_deref().ok_or_else(|| {
            LinkError::new(
                LinkErrorKind::Unreachable,
                format!(
                    "{} has no known address: link it again from there",
                    computer.name
                ),
            )
        })?;
        let nonce = nanoid::nanoid!(NONCE_LENGTH);
        let mut asked = Asked::new();
        asked.insert("from".into(), json!(self.linked.store.machine_id()));
        asked.insert("url".into(), json!(self.own_url));
        asked.insert("time".into(), json!(unix_ms()));
        asked.insert("nonce".into(), json!(nonce));
        asked.insert("tool".into(), json!(tool));
        asked.insert("arguments".into(), json!(arguments));
        if let Some(request) = request {
            asked.insert("request".into(), json!(request));
        }
        let post = Post {
            url: format!("{address}/api/computers/call"),
            name: &computer.name,
            link_box: link_box(&computer.secret, Purpose::Call)?,
            link: Some(&computer.id),
            timeout,
        };
        let mut answer = self.post(post, &asked).await?;
        if answer.get("nonce").and_then(Value::as_str) != Some(nonce.as_str()) {
            return Err(LinkError::new(
                LinkErrorKind::Refused,
                format!("{} answered a different call", computer.name),
            ));
        }
        if let Some(error) = answer.get("error").and_then(Value::as_str) {
            return Err(LinkError::new(
                LinkErrorKind::Refused,
                format!("{}: {error}", computer.name),
            ));
        }
        Ok(answer.remove("result").unwrap_or_else(|| json!({})))
    }

    async fn post(&self, post: Post<'_>, asked: &Asked) -> Result<Asked, LinkError> {
        let refused = |message: String| LinkError::new(LinkErrorKind::Refused, message);
        let mut envelope = Asked::new();
        if let Some(link) = post.link {
            envelope.insert("id".into(), json!(link));
        }
        let sealed = post
            .link_box
            .seal(asked, Direction::Request)
            .map_err(refused)?;
        envelope.insert("box".into(), json!(sealed));
        let body = Value::Object(envelope).to_string();
        if body.len() > MAX_BODY {
            return Err(refused(
                "that is too long to send to another computer".to_string(),
            ));
        }
        let answer = self.send(&post.url, post.name, body, post.timeout).await?;
        answer["box"]
            .as_str()
            .and_then(|sealed| post.link_box.open(sealed, Direction::Reply))
            .ok_or_else(|| {
                refused(format!(
                    "the answer from {} could not be verified",
                    post.name
                ))
            })
    }

    /// Posts JSON to another computer and reads its JSON answer, unless it refused.
    pub(super) async fn send(
        &self,
        url: &str,
        name: &str,
        body: String,
        timeout: Duration,
    ) -> Result<Value, LinkError> {
        let silent = |error: reqwest::Error| {
            LinkError::new(
                if error.is_connect() {
                    LinkErrorKind::Unreachable
                } else {
                    LinkErrorKind::Unanswered
                },
                format!("{name} did not answer: Alethe must be open there, with remote control on"),
            )
        };
        let mut response = http_client()?
            .post(url)
            .header("Content-Type", "application/json")
            .timeout(timeout)
            .body(body)
            .send()
            .await
            .map_err(silent)?;
        let status = response.status().as_u16();
        let mut received = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(silent)? {
            if received.len() + chunk.len() > LONGEST_ANSWER {
                return Err(LinkError::new(
                    LinkErrorKind::Refused,
                    format!("the answer from {name} is too large"),
                ));
            }
            received.extend_from_slice(&chunk);
        }
        let answer: Value = serde_json::from_slice(&received).unwrap_or_default();
        if status != 200 {
            return Err(failure(status, &answer, name));
        }
        Ok(answer)
    }
}

fn may_have_run(name: &str) -> LinkError {
    LinkError::new(
        LinkErrorKind::Unanswered,
        format!(
            "{name} did not answer in time, so it may have run: check with alethe_terminals or alethe_read_terminal there before sending it again"
        ),
    )
}

fn link_box(secret: &str, purpose: Purpose) -> Result<LinkBox, LinkError> {
    LinkBox::new(secret, purpose).map_err(|message| LinkError::new(LinkErrorKind::Refused, message))
}

fn failure(status: u16, answer: &Value, name: &str) -> LinkError {
    let kind = match status {
        401 => LinkErrorKind::ExpiredLink,
        404 => LinkErrorKind::Unsupported,
        409 => LinkErrorKind::LimitReached,
        429 => LinkErrorKind::Busy,
        _ => LinkErrorKind::Refused,
    };
    let said = answer["error"]
        .as_str()
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("error {status}"));
    LinkError::new(kind, format!("{name} refused it: {said}"))
}

/// No proxy, no redirects, no cookies: the other computer is on this network and answers itself.
fn http_client() -> Result<&'static reqwest::Client, LinkError> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(CONNECT_TIMEOUT)
                .build()
                .ok()
        })
        .as_ref()
        .ok_or_else(|| {
            LinkError::new(
                LinkErrorKind::Refused,
                "this computer could not open a network connection",
            )
        })
}

/// `http://192.168.0.10:9340/?pair=TOKEN` as its address and token.
pub(super) fn pairing_link(text: &str) -> Result<(String, String), LinkError> {
    let invalid = || {
        LinkError::new(
            LinkErrorKind::InvalidLink,
            "that is not a link from another Alethe",
        )
    };
    let (address, _) = base_address(text.trim()).ok_or_else(invalid)?;
    let url = reqwest::Url::parse(text.trim()).map_err(|_| invalid())?;
    let token = url
        .query_pairs()
        .find(|(key, value)| key == "pair" && !value.is_empty())
        .map(|(_, value)| value.into_owned())
        .ok_or_else(invalid)?;
    Ok((address, token))
}

/// `http://<ip>:<port>` of a URL, and the ip. Remote control is never served under a name.
pub(super) fn base_address(url: &str) -> Option<(String, IpAddr)> {
    let url = reqwest::Url::parse(url).ok()?;
    if url.scheme() != "http" || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let host = url.host_str()?;
    let ip: IpAddr = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .parse()
        .ok()?;
    let port = url.port_or_known_default()?;
    Some((format!("http://{host}:{port}"), ip))
}
