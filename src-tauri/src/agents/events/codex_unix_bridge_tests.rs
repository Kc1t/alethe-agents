use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Stdio;

use super::codex_unix_bridge::{server_block, write_bridge};

const TAG: &str = "0a1b2c3d";
const PLANNER: &str = "pane-1";

struct Bridge {
    dir: PathBuf,
    script: PathBuf,
}

impl Bridge {
    fn to(port: u16, token: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("alethe-sh-bridge-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).unwrap();
        let script = write_bridge(&dir, TAG, port, token).unwrap();
        Self { dir, script }
    }

    fn answers(&self, planner: Option<&str>, asked: &str) -> Vec<serde_json::Value> {
        let mut command = crate::process::child_env::command("/bin/sh");
        command.arg(&self.script).env_remove("ALETHE_INSTANCE");
        match planner {
            Some(planner) => command.env("ALETHE_PLANNER", planner),
            None => command.env_remove("ALETHE_PLANNER"),
        };
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(asked.as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        String::from_utf8(output.stdout)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn header(request: &tiny_http::Request, name: &'static str) -> String {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.to_string())
        .unwrap_or_default()
}

/// Answers `count` requests with what they carried, or with `status` and no body.
fn echo_server(count: usize, status: u16) -> u16 {
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let port = server.server_addr().to_ip().unwrap().port();
    std::thread::spawn(move || {
        for _ in 0..count {
            let mut request = server.recv().unwrap();
            let mut body = String::new();
            request.as_reader().read_to_string(&mut body).unwrap();
            let seen = serde_json::json!({
                "path": request.url(),
                "token": header(&request, "X-Alethe-Token"),
                "planner": header(&request, "X-Alethe-Planner"),
                "body": body,
            });
            let text = if status == 200 {
                seen.to_string()
            } else {
                String::new()
            };
            let _ =
                request.respond(tiny_http::Response::from_string(text).with_status_code(status));
        }
    });
    port
}

#[test]
fn it_carries_each_line_to_alethe_with_the_planner_and_the_token() {
    let bridge = Bridge::to(echo_server(2, 200), r#"to"k\en"#);
    let first = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"text":"ação \\n 100% \"$HOME\" `x`"}}"#;
    let answers = bridge.answers(Some(PLANNER), &format!("{first}\n\n{{\"id\":2}}"));

    assert_eq!(answers.len(), 2);
    assert_eq!(answers[0]["path"], "/mcp");
    assert_eq!(answers[0]["token"], r#"to"k\en"#);
    assert_eq!(answers[0]["planner"], PLANNER);
    assert_eq!(answers[0]["body"], first);
    assert_eq!(answers[1]["body"], r#"{"id":2}"#);
}

#[test]
fn a_call_longer_than_a_pipe_arrives_whole() {
    let bridge = Bridge::to(echo_server(1, 200), "token");
    let asked = format!(
        r#"{{"id":1,"params":{{"text":"{}"}}}}"#,
        "a".repeat(2_000_000)
    );

    assert_eq!(bridge.answers(Some(PLANNER), &asked)[0]["body"], asked);
}

#[test]
fn failures_answer_the_request_that_asked_and_never_a_notification() {
    let refused = Bridge::to(echo_server(1, 401), "token");
    let answers = refused.answers(
        Some(PLANNER),
        r#"{"jsonrpc":"2.0","id":"a-1","method":"tools/call","params":{"id":9}}"#,
    );
    assert_eq!(answers[0]["id"], "a-1");
    assert_eq!(answers[0]["error"]["code"], -32000);

    // Port 1 is never open: nothing answers there.
    let closed = Bridge::to(1, "token");
    let lines =
        "{\"method\":\"notifications/x\",\"params\":{\"id\":9}}\n{\"id\":7,\"method\":\"ping\"}\n";
    let answers = closed.answers(Some(PLANNER), lines);
    assert_eq!(answers.len(), 1);
    assert_eq!(answers[0]["id"], 7);
}

#[test]
fn codex_opened_outside_alethe_gets_a_server_with_no_tools() {
    let bridge = Bridge::to(1, "token");
    let lines = "{\"id\":0,\"method\":\"initialize\",\"params\":{}}\n{\"method\":\"notifications/initialized\"}\n{\"id\":1,\"method\":\"tools/list\"}\n{\"id\":2,\"method\":\"tools/call\"}\n";
    let answers = bridge.answers(None, lines);

    assert_eq!(answers.len(), 3);
    assert_eq!(answers[0]["result"]["serverInfo"]["name"], "alethe");
    assert_eq!(answers[1]["result"]["tools"], serde_json::json!([]));
    assert_eq!(answers[2]["error"]["code"], -32601);
}

#[test]
fn the_token_stays_in_a_file_only_its_owner_reads() {
    let bridge = Bridge::to(8123, "secret-token");
    let script = std::fs::read_to_string(&bridge.script).unwrap();
    let endpoint = bridge.dir.join(format!("alethe-codex-mcp-{TAG}.curl"));
    let block = server_block(&bridge.script);

    assert!(!script.contains("secret-token") && !block.contains("secret-token"));
    assert!(std::fs::read_to_string(&endpoint)
        .unwrap()
        .contains("secret-token"));
    let mode = std::fs::metadata(&endpoint).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    let document = block.parse::<toml_edit::DocumentMut>().unwrap();
    let server = &document["mcp_servers"]["alethe"];
    assert_eq!(server["command"].as_str(), Some("/bin/sh"));
    assert_eq!(server["args"][0].as_str(), bridge.script.to_str());
    assert_eq!(
        server["env_vars"].as_array().map(toml_edit::Array::len),
        Some(2)
    );
}
