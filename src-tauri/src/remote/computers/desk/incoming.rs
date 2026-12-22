//! The computer that is asked: one request at a time, linked only after the person here accepts it and
//! the person there confirms the same number.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::super::link_box::{Direction, LinkBox, Purpose};
use super::super::server::{own_address, Answer, OFF};
use super::super::store::{clean_name, clean_platform, now_iso, LinkedComputer};
use super::super::LINK_ID_LENGTH;
use super::handshake::{Agreed, OwnKey, Picked, Side, Value32};
use super::messages::{
    decode, encode, picked, Ask, AskReply, Caller, Outcome, ResultBody, Says, Show, ASK, RESULT,
    SHOW, VERSION,
};
use super::{default_url, lock, Desk, LINK_TIME};

/// How long a computer that asked has to show what it picked. It does so at once; one that does not
/// would keep everyone else waiting.
const SHOW_TIME: Duration = Duration::from_secs(10);
const ASKS_WINDOW: Duration = Duration::from_secs(300);
const ASKS_PER_WINDOW: usize = 6;
const REQUEST_ID_LENGTH: usize = 21;

const OVER: &str = "That link request is over";
const BUSY: &str = "Another link request is open there";

pub(super) struct Incoming {
    request: String,
    address: IpAddr,
    caller: Caller,
    started: Instant,
    stage: Stage,
}

enum Stage {
    /// It asked and showed nothing yet, so there is no number to compare.
    Committed {
        commitment: Value32,
        own: Option<OwnKey>,
    },
    Shown(Agreed),
    Accepted(Agreed),
    Refused(Agreed),
    /// Kept so a computer that missed the answer can ask for it again.
    Linked {
        agreed: Agreed,
        id: String,
    },
}

impl Incoming {
    fn is_over(&self) -> bool {
        let time = match self.stage {
            Stage::Committed { .. } => SHOW_TIME,
            _ => LINK_TIME,
        };
        self.started.elapsed() >= time
    }

    /// Whether it still keeps others from asking.
    fn is_open(&self) -> bool {
        !self.is_over() && !matches!(self.stage, Stage::Refused(_) | Stage::Linked { .. })
    }
}

/// What the person here sees of a request.
pub(super) struct Seen {
    pub name: String,
    pub platform: String,
    pub code: String,
    pub accepted: bool,
    pub expires_in: Duration,
}

impl Desk {
    pub(super) fn answer(&self, path: &str, body: &[u8], address: IpAddr) -> Option<Answer> {
        if !self.linked.is_active() {
            return Some(Answer::error(403, OFF));
        }
        let answer = match path {
            ASK => self.answer_ask(body, address),
            SHOW => self.answer_show(body, address),
            RESULT => self.answer_result(body, address),
            _ => return None,
        };
        Some(answer.unwrap_or_else(|| Answer::error(401, OVER)))
    }

    fn answer_ask(&self, body: &[u8], address: IpAddr) -> Option<Answer> {
        if !self.may_ask(address) {
            return Some(Answer::error(429, "Too many link requests: wait a while"));
        }
        let ask: Ask = serde_json::from_slice(body).ok()?;
        if ask.version != VERSION {
            return Some(Answer::error(404, "That version cannot link here"));
        }
        let commitment = decode(&ask.commitment).filter(|_| ask.computer.is_plausible())?;
        let store = &self.linked.store;
        if ask.computer.machine_id == store.machine_id() {
            return Some(Answer::error(400, "That is this same computer"));
        }
        if !store.has_room_for(Some(&ask.computer.machine_id)) {
            return Some(Answer::error(409, "Too many computers are linked there"));
        }
        let own = match OwnKey::new() {
            Ok(own) => own,
            Err(message) => return Some(Answer::error(500, &message)),
        };
        let mut incoming = lock(&self.incoming);
        let is_same = |open: &Incoming| {
            open.address == address && open.caller.machine_id == ask.computer.machine_id
        };
        if incoming
            .as_ref()
            .is_some_and(|open| open.is_open() && !is_same(open))
        {
            return Some(Answer::error(429, BUSY));
        }
        let reply = AskReply {
            request: nanoid::nanoid!(REQUEST_ID_LENGTH),
            computer: self.caller(),
            key: encode(&own.picked.key),
            nonce: encode(&own.picked.nonce),
        };
        let had_one = incoming.is_some();
        *incoming = Some(Incoming {
            request: reply.request.clone(),
            address,
            caller: ask.computer,
            started: Instant::now(),
            stage: Stage::Committed {
                commitment,
                own: Some(own),
            },
        });
        drop(incoming);
        if had_one {
            self.host.desk_changed();
        }
        Some(Answer::json(&reply))
    }

    fn answer_show(&self, body: &[u8], address: IpAddr) -> Option<Answer> {
        let show: Show = serde_json::from_slice(body).ok()?;
        let mut incoming = lock(&self.incoming);
        let open = find(&mut incoming, &show.request, address)?;
        let Stage::Committed { commitment, own } = &mut open.stage else {
            return None;
        };
        let own = own.take();
        let agreed = picked(&show.key, &show.nonce)
            .filter(|theirs| theirs.commitment() == *commitment)
            .zip(own)
            .and_then(|(theirs, own)| {
                let here = self.caller();
                let asks = side(&open.caller, theirs);
                let answers = side(&here, own.picked);
                own.agree(theirs.key, &asks, &answers)
            });
        let Some(agreed) = agreed else {
            // Showing something else than what it committed to ends the request.
            *incoming = None;
            return None;
        };
        open.stage = Stage::Shown(agreed);
        drop(incoming);
        self.host.desk_changed();
        Some(Answer::json(&json!({})))
    }

    fn answer_result(&self, body: &[u8], address: IpAddr) -> Option<Answer> {
        let body: ResultBody = serde_json::from_slice(body).ok()?;
        let mut incoming = lock(&self.incoming);
        let open = find(&mut incoming, &body.request, address)?;
        let agreed = match &open.stage {
            Stage::Committed { .. } => return None,
            Stage::Shown(agreed)
            | Stage::Accepted(agreed)
            | Stage::Refused(agreed)
            | Stage::Linked { agreed, .. } => agreed.clone(),
        };
        let link_box = LinkBox::new(&agreed.secret, Purpose::Link).ok()?;
        let asked = link_box.open(&body.sealed, Direction::Request)?;
        let says = Says::deserialize(asked.get("says")?).ok()?;

        let mut reply = Map::new();
        let mut is_new = false;
        let outcome = match (&open.stage, says) {
            (Stage::Linked { id, .. }, _) => {
                reply.insert("id".into(), json!(id));
                Outcome::Linked
            }
            (_, Says::Cancel) => {
                *incoming = None;
                drop(incoming);
                self.host.desk_changed();
                reply.insert("outcome".into(), json!(Outcome::Refused));
                return Some(Answer::sealed(&link_box, &reply));
            }
            (Stage::Refused(_), _) => Outcome::Refused,
            (Stage::Accepted(_), Says::Same) => {
                let url = asked.get("url").and_then(Value::as_str);
                let link = LinkedComputer {
                    id: nanoid::nanoid!(LINK_ID_LENGTH),
                    name: clean_name(&open.caller.name),
                    platform: clean_platform(&open.caller.platform),
                    url: Some(
                        url.and_then(|url| own_address(url, address))
                            .unwrap_or_else(|| default_url(address)),
                    ),
                    secret: agreed.secret.clone(),
                    linked_at: now_iso(),
                    machine_id: open.caller.machine_id.clone(),
                };
                let id = link.id.clone();
                if let Err(error) = self.linked.store.add(link) {
                    return Some(Answer::error(500, &error.message));
                }
                reply.insert("id".into(), json!(id));
                open.stage = Stage::Linked { agreed, id };
                is_new = true;
                Outcome::Linked
            }
            (Stage::Accepted(_), Says::Wait) => Outcome::Accepted,
            _ => Outcome::Waiting,
        };
        drop(incoming);
        reply.insert("outcome".into(), json!(outcome));
        reply.insert("url".into(), json!(self.host.own_url()));
        if is_new {
            self.host.desk_changed();
            self.host.linked();
        }
        Some(Answer::sealed(&link_box, &reply))
    }

    /// The person here answered the request on screen. `false` when there is none.
    pub(super) fn answer_person(&self, accept: bool) -> bool {
        let mut incoming = lock(&self.incoming);
        let Some(open) = incoming.as_mut().filter(|open| !open.is_over()) else {
            return false;
        };
        let agreed = match &open.stage {
            Stage::Shown(agreed) => agreed.clone(),
            // Changing one's mind while the other side did not confirm yet.
            Stage::Accepted(agreed) if !accept => agreed.clone(),
            _ => return false,
        };
        open.stage = if accept {
            Stage::Accepted(agreed)
        } else {
            Stage::Refused(agreed)
        };
        drop(incoming);
        self.host.desk_changed();
        true
    }

    /// The request the person here still has to answer, or that waits for the other side.
    pub(super) fn seen(&self) -> Option<Seen> {
        let incoming = lock(&self.incoming);
        let open = incoming.as_ref().filter(|open| open.is_open())?;
        let (agreed, accepted) = match &open.stage {
            Stage::Shown(agreed) => (agreed, false),
            Stage::Accepted(agreed) => (agreed, true),
            _ => return None,
        };
        Some(Seen {
            name: clean_name(&open.caller.name),
            platform: clean_platform(&open.caller.platform),
            code: agreed.code.clone(),
            accepted,
            expires_in: LINK_TIME.saturating_sub(open.started.elapsed()),
        })
    }

    /// Counts this one, so an address cannot keep putting requests on the screen here.
    fn may_ask(&self, address: IpAddr) -> bool {
        let mut asks = lock(&self.asks);
        asks.retain(|_, times| {
            times.retain(|time| time.elapsed() < ASKS_WINDOW);
            !times.is_empty()
        });
        let times = asks.entry(address).or_default();
        if times.len() >= ASKS_PER_WINDOW {
            return false;
        }
        times.push(Instant::now());
        true
    }

    #[cfg(test)]
    pub(super) fn age_incoming(&self, by: Duration) {
        if let Some(open) = lock(&self.incoming).as_mut() {
            open.started = open.started.checked_sub(by).expect("a clock that old");
        }
    }
}

pub(super) fn side(caller: &Caller, picked: Picked) -> Side<'_> {
    Side {
        machine_id: &caller.machine_id,
        name: &caller.name,
        platform: &caller.platform,
        picked,
    }
}

/// A request is only continued from the address that made it.
fn find<'a>(
    incoming: &'a mut Option<Incoming>,
    request: &str,
    address: IpAddr,
) -> Option<&'a mut Incoming> {
    incoming
        .as_mut()
        .filter(|open| open.request == request && open.address == address && !open.is_over())
}
