//! The computer that asks: it picks one found on the network, shows the number and waits for both
//! people to agree.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::super::client::{base_address, Client};
use super::super::link_box::{Direction, LinkBox, Purpose};
use super::super::server::own_address;
use super::super::store::{clean_name, clean_platform, now_iso, LinkedComputer};
use super::super::{LinkError, LinkErrorKind};
use super::handshake::{Agreed, OwnKey};
use super::incoming::side;
use super::messages::{
    encode, picked, Ask, AskReply, Outcome, ResultBody, Says, Show, ASK, RESULT, SHOW, VERSION,
};
use super::nearby::Found;
use super::{default_url, lock, Desk, LINK_TIME};

const STEP_TIMEOUT: Duration = Duration::from_secs(6);
const POLL_EVERY: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Progress {
    /// The number is on both screens and nobody here confirmed it yet.
    Comparing,
    /// Confirmed here; the other side did not accept yet.
    Waiting,
    Linked,
    Refused,
    Expired,
    Failed(LinkErrorKind),
}

impl Progress {
    fn is_open(self) -> bool {
        matches!(self, Self::Comparing | Self::Waiting)
    }
}

#[derive(Clone)]
pub(super) struct Outgoing {
    request: String,
    pub address: String,
    machine_id: String,
    pub name: String,
    pub platform: String,
    pub code: String,
    secret: String,
    started: Instant,
    pub progress: Progress,
}

impl Desk {
    /// Asks a computer found on the network. Ends with the number on both screens.
    pub(super) async fn ask(&self, found: &Found) -> Result<(), LinkError> {
        let client = self.client();
        if !self.linked.store.has_room_for(Some(&found.machine_id)) {
            return Err(LinkError::new(
                LinkErrorKind::LimitReached,
                "too many computers are linked here",
            ));
        }
        self.cancel().await;
        let refused = |message: &str| LinkError::new(LinkErrorKind::Refused, message);
        let own = OwnKey::new().map_err(|message| refused(&message))?;
        let own_picked = own.picked;
        let ask = Ask {
            version: VERSION,
            computer: self.caller(),
            commitment: encode(&own_picked.commitment()),
        };
        let reply = self.step(&client, found, ASK, &json!(ask)).await?;
        let reply: AskReply = serde_json::from_value(reply)
            .map_err(|_| LinkError::new(LinkErrorKind::Unsupported, "an unknown answer"))?;
        if !reply.computer.is_plausible() || reply.computer.machine_id != found.machine_id {
            return Err(refused("another computer answered"));
        }
        let agreed: Agreed = picked(&reply.key, &reply.nonce)
            .and_then(|theirs| {
                let asks = side(&ask.computer, own_picked);
                let answers = side(&reply.computer, theirs);
                own.agree(theirs.key, &asks, &answers)
            })
            .ok_or_else(|| refused("the other computer sent an unusable key"))?;
        let show = Show {
            request: reply.request.clone(),
            key: encode(&own_picked.key),
            nonce: encode(&own_picked.nonce),
        };
        self.step(&client, found, SHOW, &json!(show)).await?;
        *lock(&self.outgoing) = Some(Outgoing {
            request: reply.request,
            address: found.address.clone(),
            machine_id: reply.computer.machine_id,
            name: clean_name(&reply.computer.name),
            platform: clean_platform(&reply.computer.platform),
            code: agreed.code,
            secret: agreed.secret,
            started: Instant::now(),
            progress: Progress::Comparing,
        });
        self.host.desk_changed();
        Ok(())
    }

    /// The person here saw the same number on the other computer.
    pub(super) fn confirm(&self) {
        self.move_on(None, |progress| {
            (progress == Progress::Comparing).then_some(Progress::Waiting)
        });
    }

    /// Gives up the request, telling the other side, or puts away one that ended.
    pub(super) async fn cancel(&self) {
        let Some(asked) = lock(&self.outgoing).take() else {
            return;
        };
        if asked.progress.is_open() {
            let _ = self.say(&asked, Says::Cancel).await;
        }
        self.host.desk_changed();
    }

    pub(super) fn asked(&self) -> Option<Outgoing> {
        lock(&self.outgoing).clone()
    }

    /// Follows the request until it ends, one question a second.
    pub(super) async fn follow(self: Arc<Self>) {
        let Some(request) = self.asked().map(|asked| asked.request) else {
            return;
        };
        while self.follow_once(&request).await {
            tokio::time::sleep(POLL_EVERY).await;
        }
    }

    /// Whether the request goes on.
    pub(super) async fn follow_once(&self, request: &str) -> bool {
        let Some(asked) = self
            .asked()
            .filter(|asked| asked.request == request && asked.progress.is_open())
        else {
            return false;
        };
        let end = |progress| self.move_on(Some(request), |_| Some(progress));
        if asked.started.elapsed() >= LINK_TIME {
            end(Progress::Expired);
            return false;
        }
        let says = match asked.progress {
            Progress::Waiting => Says::Same,
            _ => Says::Wait,
        };
        let reply = match self.say(&asked, says).await {
            Ok(reply) => reply,
            // It went away or forgot the request; a network that failed once may come back.
            Err(error) if error.kind == LinkErrorKind::ExpiredLink => {
                end(Progress::Expired);
                return false;
            }
            // Unanswered, it may have linked there: asking again gives the same link.
            Err(error)
                if [LinkErrorKind::Unreachable, LinkErrorKind::Unanswered]
                    .contains(&error.kind) =>
            {
                return true
            }
            Err(error) => {
                end(Progress::Failed(error.kind));
                return false;
            }
        };
        let outcome = reply
            .get("outcome")
            .and_then(|outcome| Outcome::deserialize(outcome).ok());
        match outcome {
            Some(Outcome::Waiting | Outcome::Accepted) => return true,
            Some(Outcome::Refused) => end(Progress::Refused),
            // Never linked before the person here confirmed the number, whatever the answer says.
            Some(Outcome::Linked) if says == Says::Same => {
                end(match self.keep(&asked, &reply).await {
                    Ok(()) => Progress::Linked,
                    Err(error) => Progress::Failed(error.kind),
                });
            }
            _ => end(Progress::Failed(LinkErrorKind::Refused)),
        }
        false
    }

    async fn keep(&self, asked: &Outgoing, reply: &Map<String, Value>) -> Result<(), LinkError> {
        let (Some(id), Some((_, ip))) = (
            reply.get("id").and_then(Value::as_str),
            base_address(&asked.address),
        ) else {
            return Err(LinkError::new(
                LinkErrorKind::Unsupported,
                "an unknown answer",
            ));
        };
        let url = reply
            .get("url")
            .and_then(Value::as_str)
            .and_then(|url| own_address(url, ip))
            .unwrap_or_else(|| default_url(ip));
        let computer = LinkedComputer {
            id: id.to_string(),
            name: asked.name.clone(),
            platform: asked.platform.clone(),
            url: Some(url),
            secret: asked.secret.clone(),
            linked_at: now_iso(),
            machine_id: asked.machine_id.clone(),
        };
        self.client().keep(computer).await?;
        self.host.linked();
        Ok(())
    }

    async fn say(&self, asked: &Outgoing, says: Says) -> Result<Map<String, Value>, LinkError> {
        let failed = |message: String| LinkError::new(LinkErrorKind::Refused, message);
        let link_box = LinkBox::new(&asked.secret, Purpose::Link).map_err(failed)?;
        let mut message = Map::new();
        message.insert("says".into(), json!(says));
        message.insert("url".into(), json!(self.host.own_url()));
        let sealed = link_box
            .seal(&message, Direction::Request)
            .map_err(failed)?;
        let body = json!(ResultBody {
            request: asked.request.clone(),
            sealed,
        });
        let url = format!("{}{RESULT}", asked.address);
        let answer = self
            .client()
            .send(&url, &asked.name, body.to_string(), STEP_TIMEOUT)
            .await?;
        answer["box"]
            .as_str()
            .and_then(|sealed| link_box.open(sealed, Direction::Reply))
            .ok_or_else(|| failed("the answer could not be verified".to_string()))
    }

    async fn step(
        &self,
        client: &Client,
        found: &Found,
        path: &str,
        body: &Value,
    ) -> Result<Value, LinkError> {
        let url = format!("{}{path}", found.address);
        client
            .send(&url, &found.name, body.to_string(), STEP_TIMEOUT)
            .await
    }

    /// Changes the progress of `request`, or of whichever is open, when `change` says so.
    fn move_on(&self, request: Option<&str>, change: impl FnOnce(Progress) -> Option<Progress>) {
        let mut outgoing = lock(&self.outgoing);
        let Some(asked) = outgoing
            .as_mut()
            .filter(|asked| request.is_none_or(|request| asked.request == request))
        else {
            return;
        };
        let Some(next) = change(asked.progress) else {
            return;
        };
        asked.progress = next;
        drop(outgoing);
        self.host.desk_changed();
    }

    #[cfg(test)]
    pub(super) fn request(&self) -> Option<String> {
        self.asked().map(|asked| asked.request)
    }

    #[cfg(test)]
    pub(super) fn age_outgoing(&self, by: Duration) {
        if let Some(asked) = lock(&self.outgoing).as_mut() {
            asked.started = asked.started.checked_sub(by).expect("a clock that old");
        }
    }
}
