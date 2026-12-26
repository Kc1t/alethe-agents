//! The host's view of the desktop: every [`HostBackend`] call goes to the engine.

use alethe_host::{
    BackendResult, CommandContext, DeviceContext, DeviceEvent, HostBackend, HostHandle, Page,
    PairingPolicy, PairingRequest, Snapshot, TerminalOpen,
};
use alethe_proto::ids::SessionId;
use alethe_proto::messages::{AnswerQuestion, CreateSession, DecideApproval, SendMessage};
use alethe_proto::model::{ComputerInfo, SessionSummary};

use super::engine::Engine;

impl HostBackend for Engine {
    fn attach(&self, handle: HostHandle) {
        Engine::attach(self, handle);
    }

    fn computer(&self) -> ComputerInfo {
        Engine::computer(self)
    }

    fn sessions(&self) -> Vec<SessionSummary> {
        Engine::sessions(self)
    }

    fn timeline_snapshot(&self, session: &SessionId, limit: u16) -> BackendResult<Snapshot> {
        self.snapshot(session, limit)
    }

    fn timeline_page(&self, session: &SessionId, before: u64, limit: u16) -> BackendResult<Page> {
        self.page(session, before, limit)
    }

    fn create_session(
        &self,
        context: &CommandContext,
        request: CreateSession,
    ) -> BackendResult<SessionId> {
        Engine::create_session(self, &context.device.name, request)
    }

    fn send_message(&self, context: &CommandContext, request: SendMessage) -> BackendResult<()> {
        Engine::send_message(self, &context.device.name, request)
    }

    fn answer(&self, context: &CommandContext, request: AnswerQuestion) -> BackendResult<()> {
        Engine::answer(self, &context.device.name, request)
    }

    fn decide(&self, context: &CommandContext, request: DecideApproval) -> BackendResult<()> {
        Engine::decide(self, &context.device.name, request)
    }

    fn stop(&self, context: &CommandContext, session: &SessionId) -> BackendResult<()> {
        Engine::stop(self, &context.device.name, session)
    }

    fn resume(&self, context: &CommandContext, session: &SessionId) -> BackendResult<()> {
        Engine::resume(self, &context.device.name, session)
    }

    fn terminal_open(
        &self,
        _device: &DeviceContext,
        session: &SessionId,
    ) -> BackendResult<TerminalOpen> {
        Engine::terminal_open(self, session)
    }

    fn terminal_input(
        &self,
        _device: &DeviceContext,
        session: &SessionId,
        data: &[u8],
    ) -> BackendResult<()> {
        Engine::terminal_input(self, session, data)
    }

    fn terminal_resize(
        &self,
        _device: &DeviceContext,
        session: &SessionId,
        cols: u16,
        rows: u16,
    ) -> BackendResult<()> {
        Engine::terminal_resize(self, session, cols, rows)
    }

    fn terminal_close(&self, session: &SessionId) {
        Engine::terminal_close(self, session);
    }

    fn pairing_request(&self, request: &PairingRequest) -> PairingPolicy {
        Engine::pairing_request(self, request)
    }

    fn device_event(&self, event: DeviceEvent) {
        Engine::device_event(self, event);
    }
}
