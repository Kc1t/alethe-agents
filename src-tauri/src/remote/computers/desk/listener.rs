//! Where link requests arrive: a listener of their own that answers the three link routes and nothing
//! else, so a computer can be asked while remote control is off.

use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use super::Desk;
use crate::remote::http::{read_request, respond};
use crate::remote::util::bind_listener;

const FIRST_PORT: u16 = 9361;
const LAST_PORT: u16 = 9380;
const ACCEPT_EVERY: Duration = Duration::from_millis(50);
const SOCKET_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_CONNECTIONS: usize = 8;
const NOT_FOUND: &str = r#"{"error":"Not found"}"#;

/// Listens until dropped.
pub(super) struct Listener {
    pub port: u16,
    stop: Arc<AtomicBool>,
}

impl Listener {
    pub(super) fn open(desk: &Arc<Desk>, host: &str) -> Result<Self, String> {
        let failed = || {
            format!("link requests could not be heard: ports {FIRST_PORT}-{LAST_PORT} are in use")
        };
        let listener = bind_listener(host, FIRST_PORT, LAST_PORT).ok_or_else(failed)?;
        let port = listener.local_addr().map_err(|_| failed())?.port();
        listener.set_nonblocking(true).map_err(|_| failed())?;
        let stop = Arc::new(AtomicBool::new(false));
        let (desk, stopped) = (Arc::clone(desk), Arc::clone(&stop));
        thread::spawn(move || serve(&listener, &desk, &stopped));
        Ok(Self { port, stop })
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn serve(listener: &TcpListener, desk: &Arc<Desk>, stopped: &AtomicBool) {
    let connections = Arc::new(AtomicUsize::new(0));
    while !stopped.load(Ordering::SeqCst) {
        let Ok((stream, _)) = listener.accept() else {
            thread::sleep(ACCEPT_EVERY);
            continue;
        };
        if connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            connections.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let (desk, connections) = (Arc::clone(desk), Arc::clone(&connections));
        thread::spawn(move || {
            let _ = answer(stream, &desk);
            connections.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

fn answer(mut stream: TcpStream, desk: &Desk) -> Result<(), String> {
    let failed = |error: std::io::Error| error.to_string();
    stream.set_nonblocking(false).map_err(failed)?;
    stream
        .set_read_timeout(Some(SOCKET_TIMEOUT))
        .map_err(failed)?;
    stream
        .set_write_timeout(Some(SOCKET_TIMEOUT))
        .map_err(failed)?;
    let address = stream.peer_addr().map_err(failed)?.ip();
    let (head, body) = read_request(&mut stream)?;
    let mut first = head.split_whitespace();
    let (method, path) = (first.next(), first.next().unwrap_or_default());
    let answer = (method == Some("POST"))
        .then(|| desk.answer(path, &body, address))
        .flatten();
    match answer {
        Some(answer) => respond(&mut stream, answer.status, "application/json", &answer.body),
        None => respond(&mut stream, 404, "application/json", NOT_FOUND),
    }
}
