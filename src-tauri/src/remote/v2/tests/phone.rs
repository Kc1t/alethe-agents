//! A small phone for the end-to-end test: a real WebSocket over TCP, the real handshakes (the 2.1
//! pairing commitment included) and the real encrypted transport. Copied from the mobile
//! repository's fake desktop tests (`alethe-fake-desktop/tests/support/mod.rs`), without its fake
//! desktop.

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::time::Duration;

use alethe_proto::codec;
use alethe_proto::limits::DEFAULT_MAX_MESSAGE_BYTES;
use alethe_proto::messages::*;
use alethe_proto::model::{Cursor, ItemBody, Os, SessionState, TimelineChange, TimelineItem};
use alethe_proto::noise::{Established, Handshake, HandshakeError, PublicKey, StaticKeypair};
use alethe_proto::pairing::{PairingCode, PairingQr};
use alethe_proto::sas::{committed_sas_words, PairNonce, SasWords};
use alethe_proto::{random_u64, CommandId, DeviceId};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

/// Longest wait for any one expected message.
pub const WAIT: Duration = Duration::from_secs(10);

pub type Socket = WebSocketStream<TcpStream>;

/// Why a connection attempt failed.
#[derive(Debug)]
pub enum Failure {
    /// A plaintext refusal, addressed to this handshake.
    Rejected(HandshakeReject),
    /// A refusal inside the encrypted reconnect message 2: only the
    /// computer could have written it (contract 5.3).
    Refused(HandshakeReject),
    Other(String),
}

fn other(error: impl std::fmt::Display) -> Failure {
    Failure::Other(error.to_string())
}

/// One open, encrypted connection.
pub struct Conn {
    socket: Socket,
    established: Established,
    /// What came first on a pairing connection when it was not the
    /// computer's nonce: given back by the next [`Conn::try_recv`].
    early: VecDeque<Result<HostMessage, Failure>>,
    /// Messages skipped by [`Conn::until`], oldest first.
    backlog: VecDeque<HostMessage>,
    pub words: SasWords,
    pub computer: PublicKey,
    /// The first handshake frame this phone sent.
    pub first_frame: Vec<u8>,
}

/// A phone: its key and what it says in its hello.
pub struct Phone {
    pub keys: StaticKeypair,
    pub hello: ClientHello,
    /// Acts like a 2.0 phone: ignores the computer's commitment, sends no
    /// nonce and compares the old words.
    pub legacy: bool,
    /// Sent instead of `hello` when set (a hello of another shape).
    pub raw_hello: Option<Vec<u8>>,
}

impl Default for Phone {
    fn default() -> Self {
        Phone {
            keys: StaticKeypair::generate(),
            hello: ClientHello {
                version: PROTOCOL_VERSION,
                app: "test-phone/0.1.0".into(),
                device: DeviceInfo {
                    name: "Pixel de teste".into(),
                    os: Os::Android,
                    model: Some("Pixel 9".into()),
                },
                features: vec![features::TERMINAL.into(), features::ATTENTION.into()],
                max_message_bytes: DEFAULT_MAX_MESSAGE_BYTES,
                pair_nonce: None,
            },
            legacy: false,
            raw_hello: None,
        }
    }
}

impl Phone {
    /// A phone of contract 2.0.
    pub fn legacy() -> Phone {
        let mut phone = Phone::default();
        phone.hello.version = ProtocolVersion { major: 2, minor: 0 };
        phone.legacy = true;
        phone
    }
}

pub async fn open_socket(addr: &str) -> Result<Socket, Failure> {
    let tcp = TcpStream::connect(addr).await.map_err(other)?;
    // As the phone app does: without it, Nagle's algorithm and delayed acks
    // hold every large frame back for tens of milliseconds.
    tcp.set_nodelay(true).map_err(other)?;
    let (socket, _) = tokio_tungstenite::client_async(format!("ws://{addr}/v2"), tcp)
        .await
        .map_err(other)?;
    Ok(socket)
}

async fn next_binary(socket: &mut Socket) -> Result<Vec<u8>, Failure> {
    loop {
        let message = tokio::time::timeout(WAIT, socket.next())
            .await
            .map_err(|_| other("timed out"))?;
        match message {
            Some(Ok(Message::Binary(bytes))) => return Ok(bytes.to_vec()),
            Some(Ok(Message::Close(_))) | None => return Err(other("closed")),
            Some(Ok(_)) => continue,
            Some(Err(error)) => return Err(other(error)),
        }
    }
}

/// Reads message 2 of a handshake, refusals included.
fn read_second(handshake: &mut Handshake, frame: &[u8]) -> Result<Vec<u8>, Failure> {
    match handshake.read(frame) {
        Ok(payload) => Ok(payload),
        Err(HandshakeError::Rejected(reject)) => Err(Failure::Rejected(reject)),
        Err(error) => Err(other(error)),
    }
}

impl Phone {
    pub fn id(&self) -> DeviceId {
        self.keys.device_id()
    }

    fn hello_bytes(&self) -> Vec<u8> {
        match &self.raw_hello {
            Some(raw) => raw.clone(),
            None => codec::encode(&self.hello).unwrap(),
        }
    }

    /// Runs the pairing handshake and, with a 2.1 computer, takes its
    /// revealed nonce. Returns while the words are on screen: the caller
    /// then confirms, or reads the refusal that came instead.
    async fn pair(&self, addr: &str, mut handshake: Handshake) -> Result<Conn, Failure> {
        let mut socket = open_socket(addr).await?;
        let first = handshake.write(&[]).map_err(other)?;
        socket
            .send(Message::Binary(first.clone().into()))
            .await
            .map_err(other)?;
        let second = next_binary(&mut socket).await?;
        let payload = read_second(&mut handshake, &second)?;
        let commit = match self.legacy || payload.is_empty() {
            true => None,
            false => Some(codec::decode::<PairCommit>(&payload).map_err(other)?.commit),
        };
        let mut hello = self.hello.clone();
        hello.pair_nonce = commit.map(|_| PairNonce::generate());
        let third = handshake
            .write(&codec::encode(&hello).unwrap())
            .map_err(other)?;
        socket
            .send(Message::Binary(third.into()))
            .await
            .map_err(other)?;
        let established = handshake.finish().map_err(other)?;
        let mut conn = Conn {
            socket,
            early: VecDeque::new(),
            backlog: VecDeque::new(),
            words: established.sas_words(),
            computer: established.remote_key,
            first_frame: first,
            established,
        };
        if let (Some(commit), Some(phone)) = (commit, hello.pair_nonce) {
            match conn.try_recv().await {
                Ok(HostMessage::PairReveal(reveal)) => {
                    if !reveal.nonce.opens(&commit) {
                        return Err(other("the nonce does not open the commitment"));
                    }
                    conn.words = committed_sas_words(
                        &conn.established.handshake_hash,
                        &phone,
                        &reveal.nonce,
                    );
                }
                result => conn.early.push_back(result),
            }
        }
        Ok(conn)
    }

    /// Pairs from the QR payload; returns before confirming.
    pub async fn pair_qr(&self, uri: &str) -> Result<Conn, Failure> {
        let qr = PairingQr::parse(uri).map_err(other)?;
        let handshake =
            Handshake::pair_qr(&self.keys, &qr.computer_key, &qr.secret.psk(), random_u64())
                .map_err(other)?;
        self.pair(&qr.addresses[0], handshake).await
    }

    /// Pairs from the typed code; returns before confirming.
    pub async fn pair_code(&self, text: &str) -> Result<Conn, Failure> {
        let code = PairingCode::parse(text).map_err(other)?;
        let handshake =
            Handshake::pair_code(&self.keys, &code.psk(), random_u64()).map_err(other)?;
        self.pair(&code.address().to_string(), handshake).await
    }

    /// Reconnects to a paired computer.
    pub async fn resume(&self, addr: SocketAddr, computer: &PublicKey) -> Result<Conn, Failure> {
        let mut socket = open_socket(&addr.to_string()).await?;
        let mut handshake = Handshake::resume(&self.keys, computer, random_u64()).map_err(other)?;
        let first = handshake.write(&self.hello_bytes()).map_err(other)?;
        socket
            .send(Message::Binary(first.clone().into()))
            .await
            .map_err(other)?;
        let second = next_binary(&mut socket).await?;
        let payload = read_second(&mut handshake, &second)?;
        if !payload.is_empty() {
            return Err(Failure::Refused(codec::decode(&payload).map_err(other)?));
        }
        let established = handshake.finish().map_err(other)?;
        Ok(Conn {
            socket,
            early: VecDeque::new(),
            backlog: VecDeque::new(),
            words: established.sas_words(),
            computer: established.remote_key,
            first_frame: first,
            established,
        })
    }
}

/// Sends a captured first frame from a new socket, as an attacker replaying
/// it would, and returns the computer's answer. The socket stays open until
/// the returned guard is dropped.
pub async fn replay_first_frame(
    addr: SocketAddr,
    frame: &[u8],
) -> Result<(Socket, Vec<u8>), Failure> {
    let mut socket = open_socket(&addr.to_string()).await?;
    socket
        .send(Message::Binary(frame.to_vec().into()))
        .await
        .map_err(other)?;
    let answer = next_binary(&mut socket).await?;
    Ok((socket, answer))
}

impl Conn {
    pub async fn try_send(&mut self, message: &ClientMessage) -> Result<(), Failure> {
        let bytes = codec::encode(message).unwrap();
        let mut frames = Vec::new();
        self.established.sender.seal(&bytes, &mut frames).unwrap();
        for frame in frames {
            self.socket
                .feed(Message::Binary(frame.into()))
                .await
                .map_err(other)?;
        }
        self.socket.flush().await.map_err(other)
    }

    pub async fn send(&mut self, message: &ClientMessage) {
        self.try_send(message).await.expect("sent");
    }

    /// Answers the four words.
    pub async fn confirm(&mut self, words_match: bool) {
        self.send(&ClientMessage::PairConfirm(PairConfirm { words_match }))
            .await;
    }

    /// The next message, or the refusal or close that came instead.
    pub async fn try_recv(&mut self) -> Result<HostMessage, Failure> {
        if let Some(early) = self.early.pop_front() {
            return early;
        }
        loop {
            let frame = next_binary(&mut self.socket).await?;
            match self.established.refusal(&frame) {
                None => {}
                Some(Ok(reject)) => return Err(Failure::Rejected(reject)),
                Some(Err(error)) => return Err(other(format!("a stray refusal: {error}"))),
            }
            if let Some(bytes) = self.established.receiver.open(&frame).map_err(other)? {
                return codec::decode(&bytes).map_err(other);
            }
        }
    }

    /// Whether the computer closed the connection within `wait`, reading
    /// and dropping what came before.
    pub async fn closed_within(&mut self, wait: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            match tokio::time::timeout_at(deadline, self.socket.next()).await {
                Err(_) => return false,
                Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => return true,
                Ok(Some(Ok(_))) => continue,
            }
        }
    }

    /// Reads one frame: the message it completes, or `None` for a chunk of
    /// a message still in transfer.
    pub async fn recv_frame(&mut self) -> Option<HostMessage> {
        let frame = tokio::time::timeout(WAIT, next_binary(&mut self.socket))
            .await
            .expect("a frame in time")
            .expect("a frame");
        let bytes = self
            .established
            .receiver
            .open(&frame)
            .expect("a frame that opens")?;
        Some(codec::decode(&bytes).expect("a message that decodes"))
    }

    pub async fn recv(&mut self) -> HostMessage {
        self.try_recv().await.expect("a message")
    }

    /// The first message (backlog included) that `pick` accepts. Messages it
    /// skips stay in the backlog for later calls.
    pub async fn until<T>(&mut self, mut pick: impl FnMut(&HostMessage) -> Option<T>) -> T {
        for index in 0..self.backlog.len() {
            if let Some(found) = pick(&self.backlog[index]) {
                self.backlog.remove(index);
                return found;
            }
        }
        let deadline = tokio::time::Instant::now() + WAIT;
        loop {
            let message = tokio::time::timeout_at(deadline, self.recv())
                .await
                .expect("the expected message in time");
            if let Some(found) = pick(&message) {
                return found;
            }
            self.backlog.push_back(message);
        }
    }

    /// Messages received so far and not taken yet.
    pub fn backlog(&self) -> &VecDeque<HostMessage> {
        &self.backlog
    }

    /// Applies timeline events of `session` (backlog first) until `done`
    /// says the timeline reached the state the test waits for.
    pub async fn follow(
        &mut self,
        timeline: &mut Timeline,
        mut done: impl FnMut(&Timeline) -> bool,
    ) {
        let session = timeline.session.clone();
        while !done(timeline) {
            let event = self
                .until(|message| match message {
                    HostMessage::TimelineEvent(event) if event.session.as_str() == session => {
                        Some(event.clone())
                    }
                    _ => None,
                })
                .await;
            assert_eq!(timeline.apply(&event), Applied::InSync, "in sync");
        }
    }

    /// Sends a command with a fresh id and returns the id.
    pub async fn command(&mut self, body: CommandBody) -> CommandId {
        let id = CommandId::random();
        self.command_with(id, body).await;
        id
    }

    pub async fn command_with(&mut self, id: CommandId, body: CommandBody) {
        self.send(&ClientMessage::Command(Command {
            id,
            deadline: None,
            body,
        }))
        .await;
    }

    /// Waits for the reply to command `id`: `Ok(ack)` or `Err(error)`.
    pub async fn reply(&mut self, id: CommandId) -> Result<Ack, ErrorMessage> {
        self.until(|message| match message {
            HostMessage::Ack(ack) if ack.command == id => Some(Ok(ack.clone())),
            HostMessage::Error(error) if error.command == Some(id) => Some(Err(error.clone())),
            _ => None,
        })
        .await
    }

    pub async fn close(mut self) {
        let _ = self.socket.close(None).await;
    }
}

/// What applying an event asks of the phone (contract 9.3).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Applied {
    InSync,
    /// Out of sync: reopen the timeline without a cursor.
    Reopen,
}

/// A phone's copy of one timeline, kept the way the contract says.
#[derive(Debug, Clone)]
pub struct Timeline {
    pub session: String,
    pub items: Vec<TimelineItem>,
    pub state: SessionState,
    pub cursor: Cursor,
    pub has_older: bool,
    /// `textDelta` events applied, per item id.
    pub deltas: std::collections::HashMap<String, usize>,
}

impl Timeline {
    pub fn from_snapshot(snapshot: &TimelineSnapshot) -> Timeline {
        Timeline {
            session: snapshot.session.as_str().to_owned(),
            items: snapshot.items.clone(),
            state: snapshot.state.clone(),
            cursor: snapshot.cursor,
            has_older: snapshot.has_older,
            deltas: Default::default(),
        }
    }

    /// Applies one event with the rule of contract 9.3. The reference for
    /// phones: it never panics on what a computer sends.
    pub fn apply(&mut self, event: &TimelineEvent) -> Applied {
        assert!(
            event.cursor.epoch > self.cursor.epoch
                || (event.cursor.epoch == self.cursor.epoch && event.cursor.seq > self.cursor.seq),
            "cursors only move forward"
        );
        self.cursor = event.cursor;
        match &event.change {
            TimelineChange::Upsert(upsert) => {
                match self.items.iter_mut().find(|item| item.id == upsert.item.id) {
                    Some(item) => *item = upsert.item.clone(),
                    None => self.items.push(upsert.item.clone()),
                }
                Applied::InSync
            }
            TimelineChange::TextDelta(delta) => {
                *self.deltas.entry(delta.item_id.clone()).or_default() += 1;
                // 1. A delta for an item this phone does not have, or that is
                // not agent text: out of sync.
                let text = self
                    .items
                    .iter_mut()
                    .find(|item| item.id == delta.item_id)
                    .and_then(|item| match &mut item.body {
                        ItemBody::AgentText(text) => Some(text),
                        _ => None,
                    });
                let Some(text) = text else {
                    return Applied::Reopen;
                };
                // 2. Beyond the text: out of sync.
                let Ok(at) = usize::try_from(delta.at) else {
                    return Applied::Reopen;
                };
                if at > text.text.len() {
                    return Applied::Reopen;
                }
                // 3. Already there: nothing changes. 4. Otherwise replace
                // from `at`, which must start a character.
                if at + delta.append.len() > text.text.len() {
                    if !text.text.is_char_boundary(at) {
                        return Applied::Reopen;
                    }
                    text.text.truncate(at);
                    text.text.push_str(&delta.append);
                }
                // 5. `done` ends the stream in every case.
                if delta.done {
                    text.streaming = false;
                }
                Applied::InSync
            }
            TimelineChange::State(change) => {
                self.state = change.state.clone();
                Applied::InSync
            }
            // `reset`, and kinds this phone does not know.
            _ => Applied::Reopen,
        }
    }

    /// Texts of the finished agent messages, oldest first.
    pub fn agent_texts(&self) -> Vec<&str> {
        self.items
            .iter()
            .filter_map(|item| match &item.body {
                ItemBody::AgentText(text) if !text.streaming => Some(text.text.as_str()),
                _ => None,
            })
            .collect()
    }
}
