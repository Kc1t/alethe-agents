//! Terminal streams: a phone watching a session gets the PTY's output as it is written, through
//! a tap on the PTY's scrollback, and keeps getting it across a restart of the tab's PTY.

use std::sync::Arc;

use alethe_host::{BackendError, BackendResult, HostHandle, TerminalOpen};
use alethe_proto::ids::SessionId;

use super::{Engine, Session};
use crate::pty::scrollback::OutputTap;

/// The PTY stream a phone watches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Watch {
    pty: String,
    epoch: u64,
}

/// Hands a PTY's output to the host as it is written.
struct Tap {
    handle: HostHandle,
    session: SessionId,
}

impl OutputTap for Tap {
    fn output(&self, epoch: u64, offset: u64, data: &[u8]) {
        self.handle
            .terminal_output(&self.session, epoch, offset, data);
    }

    fn resized(&self, cols: u16, rows: u16) {
        self.handle.terminal_resized(&self.session, cols, rows);
    }
}

fn not_running() -> BackendError {
    BackendError::unavailable("The terminal is not running")
}

impl Engine {
    fn tap(&self, session: &SessionId) -> Option<Arc<dyn OutputTap>> {
        let handle = self.handle.get()?.clone();
        Some(Arc::new(Tap {
            handle,
            session: session.clone(),
        }))
    }

    pub(crate) fn terminal_open(&self, session: &SessionId) -> BackendResult<TerminalOpen> {
        let mut state = self.lock();
        let current = state
            .sessions
            .get_mut(session.as_str())
            .ok_or_else(|| BackendError::not_found("no such session"))?;
        let pty = current
            .tab
            .pty_id
            .clone()
            .filter(|pty| self.desktop.pty_alive(pty))
            .ok_or_else(not_running)?;
        let tap = self.tap(session).ok_or_else(not_running)?;
        // The replay and the tap are taken under the PTY's scrollback lock, so no output falls
        // between them.
        let start = self
            .desktop
            .terminal_tap(&pty, Some(tap))
            .ok_or_else(not_running)?;
        let watch = Watch {
            pty: pty.clone(),
            epoch: start.epoch,
        };
        if let Some(old) = current.watch.replace(watch).filter(|old| old.pty != pty) {
            self.desktop.terminal_tap(&old.pty, None);
        }
        current.watched = true;
        Ok(TerminalOpen {
            epoch: start.epoch,
            cols: start.cols,
            rows: start.rows,
            offset: start.offset,
            replay: start.replay,
            allow_control: true,
        })
    }

    /// Nobody watches anymore. Must return at once.
    pub(crate) fn terminal_close(&self, session: &SessionId) {
        let mut state = self.lock();
        if let Some(current) = state.sessions.get_mut(session.as_str()) {
            current.watched = false;
            if let Some(watch) = current.watch.take() {
                self.desktop.terminal_tap(&watch.pty, None);
            }
        }
    }

    fn watched_pty(&self, session: &SessionId) -> BackendResult<String> {
        let state = self.lock();
        let current = state
            .sessions
            .get(session.as_str())
            .ok_or_else(|| BackendError::not_found("no such session"))?;
        current
            .watch
            .as_ref()
            .map(|watch| watch.pty.clone())
            .ok_or_else(not_running)
    }

    pub(crate) fn terminal_input(&self, session: &SessionId, data: &[u8]) -> BackendResult<()> {
        let pty = self.watched_pty(session)?;
        self.desktop
            .pty_write(&pty, data)
            .map_err(|_| not_running())
    }

    pub(crate) fn terminal_resize(
        &self,
        session: &SessionId,
        cols: u16,
        rows: u16,
    ) -> BackendResult<()> {
        let pty = self.watched_pty(session)?;
        self.desktop
            .pty_resize(&pty, cols, rows)
            .map_err(|_| not_running())
    }

    /// Stops the tap. With a `reason`, phones hear that the terminal closed. Call with the state
    /// lock held.
    pub(super) fn unwatch(&self, session: &mut Session, reason: Option<&str>) {
        let Some(watch) = session.watch.take() else {
            return;
        };
        self.desktop.terminal_tap(&watch.pty, None);
        if let (Some(reason), Some(handle)) = (reason, self.handle.get()) {
            handle.terminal_closed(&session.id(), Some(reason.to_owned()));
        }
    }

    /// The tab's PTY was replaced while a phone watches it: streams the new one, starting with
    /// its scrollback. Its stream epoch is higher, so phones start over. Call with the lock held.
    pub(super) fn rewatch(&self, session: &mut Session) {
        if !session.watched {
            return;
        }
        let next = session.tab.pty_id.clone().and_then(|pty| {
            let epoch = self.desktop.terminal_epoch(&pty)?;
            Some(Watch { pty, epoch })
        });
        if session.watch.is_some() && session.watch == next {
            return;
        }
        if let Some(old) = session.watch.take() {
            self.desktop.terminal_tap(&old.pty, None);
        }
        let id = session.id();
        let (Some(next), Some(tap), Some(handle)) = (next, self.tap(&id), self.handle.get()) else {
            return;
        };
        if let Some(start) = self.desktop.terminal_tap(&next.pty, Some(tap)) {
            handle.terminal_output(&id, start.epoch, start.offset, &start.replay);
            handle.terminal_resized(&id, start.cols, start.rows);
            session.watch = Some(Watch {
                pty: next.pty,
                epoch: start.epoch,
            });
        }
    }
}
