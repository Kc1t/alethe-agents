use std::io::{ErrorKind, Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

const CALLBACK_ADDR: &str = "127.0.0.1:8888";
const CALLBACK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const ACCEPT_POLL_INTERVAL: Duration = Duration::from_millis(200);
const REQUEST_READ_TIMEOUT: Duration = Duration::from_secs(5);
const CALLBACK_TIMED_OUT: &str = "timed out waiting for the Spotify authorization";

const NOT_FOUND_RESPONSE: &[u8] = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
const SUCCESS_RESPONSE: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body style='background:#0d0d0d;color:#e8e8e8;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0'><div style='text-align:center'><h1 style='font-weight:500'>Connected to Spotify</h1><p style='color:#888'>You can close this tab and return to Alethe.</p></div></body></html>";

#[derive(Debug, Default, PartialEq)]
struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub(super) fn wait_for_oauth_callback(expected_state: &str) -> Result<String, String> {
    let listener = TcpListener::bind(CALLBACK_ADDR).map_err(|e| format!("bind 8888: {e}"))?;
    accept_callback(&listener, expected_state, Instant::now() + CALLBACK_TIMEOUT)
}

fn accept_callback(
    listener: &TcpListener,
    expected_state: &str,
    deadline: Instant,
) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    loop {
        if Instant::now() >= deadline {
            return Err(CALLBACK_TIMED_OUT.to_string());
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(ACCEPT_POLL_INTERVAL);
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        // Windows hands out accepted sockets in the listener's non-blocking mode.
        if stream.set_nonblocking(false).is_err()
            || stream.set_read_timeout(Some(REQUEST_READ_TIMEOUT)).is_err()
        {
            continue;
        }
        let mut buf = [0u8; 4096];
        let Ok(n) = stream.read(&mut buf) else {
            continue;
        };
        let Some(params) = callback_params(&String::from_utf8_lossy(&buf[..n])) else {
            let _ = stream.write_all(NOT_FOUND_RESPONSE);
            continue;
        };
        let _ = stream.write_all(SUCCESS_RESPONSE);
        let _ = stream.flush();

        if let Some(err) = params.error {
            return Err(format!("authorize error: {err}"));
        }
        if params.state.as_deref() != Some(expected_state) {
            return Err("state mismatch, possible CSRF".to_string());
        }
        return params.code.ok_or_else(|| "no code in callback".to_string());
    }
}

// GET /callback?code=...&state=... HTTP/1.1
fn callback_params(request: &str) -> Option<CallbackParams> {
    let path_and_query = request
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .unwrap_or("/");
    if !path_and_query.starts_with("/callback") {
        return None;
    }
    let query = path_and_query.split_once('?').map(|x| x.1).unwrap_or("");
    let mut params = CallbackParams::default();
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let decoded = urlencoding::decode(v).map(|s| s.into_owned()).ok();
        match k {
            "code" => params.code = decoded,
            "state" => params.state = decoded,
            "error" => params.error = decoded,
            _ => {}
        }
    }
    Some(params)
}

#[cfg(test)]
mod tests {
    use super::{accept_callback, callback_params, CALLBACK_TIMED_OUT};
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::time::{Duration, Instant};

    #[test]
    fn reads_the_code_state_and_error_of_a_callback() {
        let params =
            callback_params("GET /callback?code=a%20b&state=s1 HTTP/1.1\r\nHost: x\r\n\r\n")
                .unwrap();
        assert_eq!(params.code.as_deref(), Some("a b"));
        assert_eq!(params.state.as_deref(), Some("s1"));
        assert_eq!(params.error, None);
        assert!(callback_params("GET /favicon.ico HTTP/1.1\r\n\r\n").is_none());
    }

    #[test]
    fn gives_up_when_no_callback_arrives_before_the_deadline() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let started = Instant::now();
        let result = accept_callback(&listener, "s1", started + Duration::from_millis(300));
        assert_eq!(result, Err(CALLBACK_TIMED_OUT.to_string()));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn returns_the_code_of_a_matching_callback() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let browser = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            stream
                .write_all(b"GET /callback?code=abc&state=s1 HTTP/1.1\r\n\r\n")
                .unwrap();
            let mut response = String::new();
            let _ = stream.read_to_string(&mut response);
            response
        });
        let result = accept_callback(&listener, "s1", Instant::now() + Duration::from_secs(10));
        assert_eq!(result, Ok("abc".to_string()));
        drop(listener);
        assert!(browser.join().unwrap().starts_with("HTTP/1.1 200 OK"));
    }
}
