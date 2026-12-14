use std::process::Child;
use std::sync::{Arc, Mutex};
use std::thread;

use super::{kill_tree, ChatState};

pub(super) fn stop_process(state: &ChatState, id: &str) -> Result<(), String> {
    let session = state
        .sessions
        .lock()
        .map_err(|_| "chat state lock poisoned")?
        .remove(id);
    if let Some(session) = session {
        let child = Arc::clone(&session.child);
        thread::spawn(move || {
            if let Ok(mut child) = child.lock() {
                kill_tree(&mut child);
            }
        });
    }
    Ok(())
}

pub(super) fn forget_exited(state: &ChatState, id: &str, child: &Arc<Mutex<Child>>) {
    if let Ok(mut sessions) = state.sessions.lock() {
        if sessions
            .get(id)
            .is_some_and(|session| Arc::ptr_eq(&session.child, child))
        {
            sessions.remove(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{ChatProcess, ChatState};
    use super::forget_exited;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};

    fn start(state: &ChatState, id: &str) -> Arc<Mutex<Child>> {
        let mut command = if cfg!(windows) {
            let mut command = Command::new("cmd");
            command.args(["/C", "exit", "0"]);
            command
        } else {
            Command::new("true")
        };
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let child = Arc::new(Mutex::new(child));
        state.sessions.lock().unwrap().insert(
            id.to_string(),
            ChatProcess {
                child: Arc::clone(&child),
                stdin: Arc::new(Mutex::new(stdin)),
                next_request: 0,
            },
        );
        child
    }

    #[test]
    fn an_exited_chat_leaves_the_state_but_a_newer_one_with_the_same_id_stays() {
        let state = ChatState::default();
        let old = start(&state, "chat-1");
        let new = start(&state, "chat-1");

        forget_exited(&state, "chat-1", &old);
        assert!(state.sessions.lock().unwrap().contains_key("chat-1"));

        forget_exited(&state, "chat-1", &new);
        assert!(state.sessions.lock().unwrap().is_empty());
        for child in [old, new] {
            let _ = child.lock().unwrap().wait();
        }
    }
}
