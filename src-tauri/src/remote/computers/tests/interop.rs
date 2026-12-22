//! Runs this side against the real macOS app, by hand. Both tests are ignored: they need the other
//! app to be open and a pairing link passed through a file.

use std::time::Instant;

use super::*;

const OUT: &str = "ALETHE_LINK_OUT";
const IN: &str = "ALETHE_LINK_IN";
const SECONDS: &str = "ALETHE_LINK_SECONDS";
const DEFAULT_SECONDS: u64 = 60;

fn variable(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("set {name}"))
}

/// Writes a pairing link and answers whoever uses it until the time is up.
#[test]
#[ignore = "needs another Alethe to link to this"]
fn interop_server() {
    let here = Computer::new("Interop server");
    here.linked.set_allowed(true);
    *here.calls.reply.lock().expect("reply") = Some(Ok(json!({
        "agents": ["claude"],
        "projects": [{
            "id": "interop", "name": "Interop project", "folder": "/interop",
            "description": "Answered by the interop test.", "terminals": []
        }]
    })));
    let address = here.serve();
    std::fs::write(variable(OUT), here.pairing_link()).expect("write the link");
    println!("serving on {address}");
    let seconds = std::env::var(SECONDS)
        .ok()
        .and_then(|seconds| seconds.parse().ok())
        .unwrap_or(DEFAULT_SECONDS);
    let until = Instant::now() + Duration::from_secs(seconds);
    let mut printed = 0;
    let mut links = 0;
    while Instant::now() < until {
        let computers = here.linked.store.computers();
        if computers.len() != links {
            links = computers.len();
            let names: Vec<String> = computers
                .iter()
                .map(|computer| format!("{} ({})", computer.name, computer.platform))
                .collect();
            println!("linked computers: {names:?}");
        }
        let asked = here.asked();
        for (_, tool, arguments) in &asked[printed..] {
            println!("answered {tool} {arguments}");
        }
        printed = asked.len();
        thread::sleep(Duration::from_millis(100));
    }
    assert!(printed > 0, "no computer called a tool in {seconds}s");
}

/// Links to the app that wrote the link and calls it.
#[test]
#[ignore = "needs a pairing link from another Alethe"]
fn interop_client() {
    let link = std::fs::read_to_string(variable(IN)).expect("read the link");
    let here = Computer::new("Interop client");
    here.serve();
    let client = here.client();
    let computer = wait(client.link(&link)).expect("pair");
    println!("linked {} ({})", computer.name, computer.platform);
    let mut failures = Vec::new();
    for (tool, arguments) in [
        ("hello", json!({})),
        ("alethe_terminals", json!({})),
        ("alethe_list_folder", json!({})),
    ] {
        match wait(client.call(&computer, tool, &object(arguments))) {
            Ok(reply) => println!("{tool}: {reply}"),
            Err(error) => {
                println!("{tool} failed: {}", error.message);
                failures.push(tool);
            }
        }
    }
    wait(client.remove(&computer.id)).expect("remove");
    assert!(failures.is_empty(), "failed: {failures:?}");
}
