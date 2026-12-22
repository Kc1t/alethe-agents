use super::super::client::{base_address, pairing_link};
use super::super::LinkErrorKind;
use super::*;
use std::io::{Read, Write};

/// `asker` linked to `target`, both answering on real sockets.
fn linked_pair() -> (Computer, Computer, LinkedComputer) {
    let (asker, target) = (Computer::new("Asker"), Computer::new("Target"));
    asker.serve();
    target.serve();
    target.linked.set_allowed(true);
    let link = wait(asker.client().link(&target.pairing_link())).expect("linked");
    (asker, target, link)
}

#[test]
fn links_over_the_network_and_each_side_can_call_the_other() {
    let (asker, target, link) = linked_pair();
    assert_eq!(link.name, "Target");
    assert_eq!(link.machine_id, target.linked.store.machine_id());
    let back = target.linked.store.computers()[0].clone();
    assert_eq!(
        (back.id.as_str(), back.name.as_str()),
        (link.id.as_str(), "Asker")
    );
    assert_eq!(back.secret, link.secret);

    let arguments = object(json!({ "wait": true }));
    let reply = wait(asker.client().call(&link, "alethe_terminals", &arguments));
    assert_eq!(reply, Ok(json!({ "ran": "alethe_terminals" })));
    assert_eq!(target.asked()[0].0, link.id);

    // The other way needs its own permission.
    let refused = wait(target.client().call(&back, "alethe_terminals", &arguments));
    assert!(refused
        .expect_err("not allowed")
        .message
        .starts_with("Asker: that computer does not let linked computers control it"));
    assert_eq!(wait(target.client().allows_control(&back)), Ok(false));
    asker.linked.set_allowed(true);
    assert_eq!(wait(target.client().allows_control(&back)), Ok(true));
}

#[test]
fn removing_a_computer_removes_the_link_on_both() {
    let (asker, target, link) = linked_pair();
    wait(asker.client().remove(&link.id)).expect("removed");
    assert!(!asker.linked.has_any());
    assert!(!target.linked.has_any());
}

#[test]
fn a_computer_that_is_off_is_said_to_be_off_and_can_still_be_removed() {
    let (asker, target, mut link) = linked_pair();
    drop(target);
    // Nothing listens on a port that was just given back.
    let free = TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = free.local_addr().expect("address").port();
    drop(free);
    link.url = Some(format!("http://127.0.0.1:{port}"));
    asker
        .linked
        .store
        .move_to(&link.id, &format!("http://127.0.0.1:{port}"))
        .expect("moved");
    let error = wait(asker.client().call(&link, "alethe_terminals", &Map::new()))
        .expect_err("nobody there");
    assert_eq!(error.kind, LinkErrorKind::Unreachable);
    assert_eq!(
        error.message,
        "Target did not answer: Alethe must be open there, with remote control on"
    );
    assert_eq!(
        wait(asker.client().allows_control(&link)).map_err(|error| error.kind),
        Err(LinkErrorKind::Unreachable)
    );
    wait(asker.client().remove(&link.id)).expect("removed");
    assert!(!asker.linked.has_any());
}

#[test]
fn a_spent_link_and_its_own_link_are_refused() {
    let (asker, target) = (Computer::new("Asker"), Computer::new("Target"));
    asker.serve();
    target.serve();
    let link = target.pairing_link();
    wait(asker.client().link(&link)).expect("linked");
    let error = wait(asker.client().link(&link)).err().expect("spent");
    assert_eq!(error.kind, LinkErrorKind::ExpiredLink);
    let own = wait(asker.client().link(&asker.pairing_link()))
        .err()
        .expect("own link");
    assert_eq!(own.kind, LinkErrorKind::OwnLink);
}

#[test]
fn says_so_when_the_message_is_too_long_or_the_address_unknown() {
    let (asker, _target, mut link) = linked_pair();
    let long = object(json!({ "message": "x".repeat(70 * 1024) }));
    let error = wait(asker.client().call(&link, "alethe_send_message", &long));
    assert_eq!(
        error.expect_err("too long").message,
        "that is too long to send to another computer"
    );
    link.url = None;
    let error = wait(asker.client().call(&link, "alethe_terminals", &Map::new()));
    assert_eq!(
        error.expect_err("no address").message,
        "Target has no known address: link it again from there"
    );
}

/// Answers one call with whatever `reply` makes of the asked message.
fn impostor(secret: &str, reply: impl Fn(&Map<String, Value>) -> Value + Send + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("address");
    let secret = secret.to_string();
    thread::spawn(move || {
        use std::io::Write;
        let (mut stream, _) = listener.accept().expect("accept");
        let (_, body) = read_request(&mut stream).expect("request");
        let body: Value = serde_json::from_slice(&body).expect("json");
        let link_box = LinkBox::new(&secret, Purpose::Call).expect("key");
        let asked = body["box"]
            .as_str()
            .and_then(|sealed| link_box.open(sealed, Direction::Request))
            .unwrap_or_default();
        let sealed = link_box
            .seal(&object(reply(&asked)), Direction::Reply)
            .expect("sealed");
        let body = json!({ "box": sealed }).to_string();
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", body.len());
        let _ = stream.write_all(format!("{head}{body}").as_bytes());
    });
    format!("http://{address}")
}

#[test]
fn a_reply_to_another_call_or_from_someone_else_is_refused() {
    let here = Computer::new("Asker");
    let mut link = link_to(&here, "link", "other");
    link.name = "Target".to_string();
    let ask = |link: &LinkedComputer| {
        wait(here.client().call(link, "alethe_terminals", &Map::new()))
            .expect_err("refused")
            .message
    };
    link.url = Some(impostor(
        &link.secret,
        |_| json!({ "nonce": "an older one", "result": {} }),
    ));
    assert_eq!(ask(&link), "Target answered a different call");
    link.url = Some(impostor(
        "another secret",
        |asked| json!({ "nonce": asked.get("nonce"), "result": {} }),
    ));
    assert_eq!(ask(&link), "the answer from Target could not be verified");
}

#[test]
fn reads_only_links_an_alethe_shows() {
    assert_eq!(
        pairing_link(" http://192.168.0.10:9340/?pair=abc_-1 \n"),
        Ok(("http://192.168.0.10:9340".into(), "abc_-1".into()))
    );
    for text in [
        "",
        "hello",
        "https://192.168.0.10:9340/?pair=abc",
        "http://example.com:9340/?pair=abc",
        "http://user:pw@192.168.0.10:9340/?pair=abc",
        "http://192.168.0.10:9340/?pair=",
        "http://192.168.0.10:9340/",
    ] {
        let error = pairing_link(text).expect_err(text);
        assert_eq!(error.kind, LinkErrorKind::InvalidLink);
    }
    assert_eq!(
        base_address("http://[::1]:9340/x").map(|(address, _)| address),
        Some("http://[::1]:9340".into())
    );
}

/// Lets the first `lost` calls arrive and hangs up before their answer.
fn losing_answers(target: &Computer, link: &mut LinkedComputer, lost: usize) {
    let address = target.hub.http_url().expect("address");
    let real = address.trim_start_matches("http://").to_string();
    let relay = TcpListener::bind("127.0.0.1:0").expect("bind");
    link.url = Some(format!("http://{}", relay.local_addr().expect("address")));
    thread::spawn(move || {
        for (count, stream) in relay.incoming().enumerate() {
            let mut stream = stream.expect("stream");
            let _ = stream.set_read_timeout(Some(SOCKET_TIMEOUT));
            let Ok((head, body)) = read_request(&mut stream) else {
                continue;
            };
            let mut there = std::net::TcpStream::connect(&real).expect("connect");
            let _ = there.write_all(format!("{}\r\n\r\n", head.trim_end()).as_bytes());
            let _ = there.write_all(&body);
            let mut answer = Vec::new();
            let _ = there.read_to_end(&mut answer);
            if count >= lost {
                let _ = stream.write_all(&answer);
            }
        }
    });
}

#[test]
fn an_answer_lost_on_the_way_is_asked_for_again_without_running_twice() {
    let (asker, target, mut link) = linked_pair();
    losing_answers(&target, &mut link, 1);
    let reply = wait(
        asker
            .client()
            .call(&link, "alethe_open_terminal", &Map::new()),
    );
    assert_eq!(reply, Ok(json!({ "ran": "alethe_open_terminal" })));
    assert_eq!(target.asked().len(), 1);
}

#[test]
fn a_call_that_may_have_run_says_so() {
    let (asker, target, mut link) = linked_pair();
    losing_answers(&target, &mut link, usize::MAX);
    let limit = Duration::from_millis(1_500);
    let error =
        wait(
            asker
                .client()
                .call_within(&link, "alethe_open_terminal", &Map::new(), limit, limit),
        )
        .expect_err("lost");
    assert_eq!(error.kind, LinkErrorKind::Unanswered);
    assert!(error.message.contains("so it may have run"));
    assert_eq!(target.asked().len(), 1);
}
