//! A desktop over plain data for the end-to-end test: one workspace, PTYs that record what is
//! typed into them, and held permission requests that answer back into the engine the way the
//! app's hook listener does.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};

use crate::pty::scrollback::OutputTap;
use crate::remote::v2::desktop::{
    ActivityKind, AgentTab, Desktop, NewSession, TerminalStart, UiEvent, Workspace,
};
use crate::remote::v2::engine::Engine;

const PTY_EPOCH: u64 = 7;

struct FakePty {
    output: Vec<u8>,
    cols: u16,
    rows: u16,
    tap: Option<Arc<dyn OutputTap>>,
}

#[derive(Default)]
pub(super) struct FakeDesktop {
    pub(super) workspace: Mutex<Workspace>,
    pub(super) transcripts: Mutex<HashMap<String, PathBuf>>,
    ptys: Mutex<HashMap<String, FakePty>>,
    typed: Mutex<Vec<(String, Vec<u8>)>>,
    /// Requests the hook listener holds, by id.
    pub(super) held: Mutex<HashSet<String>>,
    pub(super) answers: Mutex<Vec<(String, Option<String>)>>,
    pub(super) present: AtomicBool,
    engine: OnceLock<Weak<Engine>>,
}

impl FakeDesktop {
    pub(super) fn attach(&self, engine: &Arc<Engine>) {
        let _ = self.engine.set(Arc::downgrade(engine));
    }

    fn engine(&self) -> Option<Arc<Engine>> {
        self.engine.get()?.upgrade()
    }

    pub(super) fn spawn_pty(&self, id: &str, scrollback: &[u8]) {
        let pty = FakePty {
            output: scrollback.to_vec(),
            cols: 100,
            rows: 30,
            tap: None,
        };
        self.ptys.lock().unwrap().insert(id.to_owned(), pty);
    }

    /// The PTY prints, as its reader thread pushes output into the scrollback.
    pub(super) fn print(&self, id: &str, bytes: &[u8]) {
        let mut ptys = self.ptys.lock().unwrap();
        let pty = ptys.get_mut(id).expect("a live PTY");
        let offset = pty.output.len() as u64;
        pty.output.extend_from_slice(bytes);
        if let Some(tap) = &pty.tap {
            tap.output(PTY_EPOCH, offset, bytes);
        }
    }

    /// Everything typed into `pty`, in order.
    pub(super) fn typed_into(&self, pty: &str) -> Vec<u8> {
        self.typed
            .lock()
            .unwrap()
            .iter()
            .filter(|(id, _)| id == pty)
            .flat_map(|(_, bytes)| bytes.clone())
            .collect()
    }
}

impl Desktop for FakeDesktop {
    fn workspace(&self) -> Workspace {
        self.workspace.lock().unwrap().clone()
    }

    fn computer_name(&self) -> String {
        "Test computer".to_owned()
    }

    fn computer_kind(&self) -> Option<alethe_proto::model::ComputerKind> {
        Some(alethe_proto::model::ComputerKind::Laptop)
    }

    fn app_version(&self) -> String {
        "1.7.10".to_owned()
    }

    fn pty_alive(&self, pty: &str) -> bool {
        self.ptys.lock().unwrap().contains_key(pty)
    }

    fn pty_write(&self, pty: &str, data: &[u8]) -> Result<(), String> {
        if !self.pty_alive(pty) {
            return Err("PTY not found".to_owned());
        }
        self.typed
            .lock()
            .unwrap()
            .push((pty.to_owned(), data.to_vec()));
        Ok(())
    }

    fn pty_resize(&self, pty: &str, cols: u16, rows: u16) -> Result<(), String> {
        let mut ptys = self.ptys.lock().unwrap();
        let pty = ptys
            .get_mut(pty)
            .ok_or_else(|| "PTY not found".to_owned())?;
        pty.cols = cols;
        pty.rows = rows;
        if let Some(tap) = &pty.tap {
            tap.resized(cols, rows);
        }
        Ok(())
    }

    fn terminal_tap(&self, pty: &str, tap: Option<Arc<dyn OutputTap>>) -> Option<TerminalStart> {
        let mut ptys = self.ptys.lock().unwrap();
        let pty = ptys.get_mut(pty)?;
        let installing = tap.is_some();
        pty.tap = tap;
        installing.then(|| TerminalStart {
            epoch: PTY_EPOCH,
            offset: 0,
            replay: pty.output.clone(),
            cols: pty.cols,
            rows: pty.rows,
        })
    }

    fn terminal_epoch(&self, pty: &str) -> Option<u64> {
        self.pty_alive(pty).then_some(PTY_EPOCH)
    }

    fn transcript(&self, tab: &AgentTab) -> Option<PathBuf> {
        self.transcripts.lock().unwrap().get(&tab.id).cloned()
    }

    fn create_session(&self, _request: NewSession) -> Result<String, String> {
        Err("this test starts no sessions".to_owned())
    }

    fn open_session(&self, _tab: &AgentTab) -> Result<(), String> {
        Ok(())
    }

    fn permission_answer(&self, hold: &str, body: Option<String>) -> Result<(), String> {
        if !self.held.lock().unwrap().remove(hold) {
            return Err(format!("no pending permission request {hold}"));
        }
        self.answers.lock().unwrap().push((hold.to_owned(), body));
        Ok(())
    }

    fn permission_release(&self, holds: &[String]) {
        for hold in holds {
            let released = self.held.lock().unwrap().remove(hold);
            if let (true, Some(engine)) = (released, self.engine()) {
                engine.permission_settled(hold, None);
            }
        }
    }

    fn ui_event(&self, _event: UiEvent) {}

    fn user_present(&self) -> bool {
        self.present.load(Ordering::SeqCst)
    }

    fn activity(&self, _device: &str, _kind: ActivityKind, _text: &str) {}
}
