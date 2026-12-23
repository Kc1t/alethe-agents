import { type AgentInput, agentInputFor } from '../agents/agentInputRegistry'
import { ptyLastIoAt } from '../pty/ptyIoClock'
import { focusAgentTab } from '../workspace/focusAgentTab'
import { findWorkingAgentTab, type WorkingAgentRef } from './workingAgents'

/** A resumed agent replays its conversation first; typing during that replay gets lost. */
export const AGENT_READY_QUIET_MS = 2_000
export const AGENT_READY_TIMEOUT_MS = 30_000
const READY_POLL_MS = 250

export type ResumeOutcome = { sent: number; failed: number }

export type ResumeStatus = 'queued' | 'sending' | 'sent' | 'failed'

export type ResumeIo = {
  focus: (target: WorkingAgentRef) => void
  exists: (target: WorkingAgentRef) => boolean
  ptyIdOf: (target: WorkingAgentRef) => string | null
  inputFor: (ptyId: string) => AgentInput | null
  lastIoAt: (ptyId: string) => number | undefined
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const DEFAULT_IO: ResumeIo = {
  focus: focusAgentTab,
  exists: (target) => Boolean(findWorkingAgentTab(target)),
  ptyIdOf: (target) => findWorkingAgentTab(target)?.ptyId ?? null,
  inputFor: agentInputFor,
  lastIoAt: ptyLastIoAt,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

async function waitForInput(
  target: WorkingAgentRef,
  io: ResumeIo,
): Promise<{ ptyId: string; input: AgentInput } | null> {
  const deadline = io.now() + AGENT_READY_TIMEOUT_MS
  while (io.now() < deadline) {
    const ptyId = io.ptyIdOf(target)
    const input = ptyId ? io.inputFor(ptyId) : null
    if (ptyId && input) return { ptyId, input }
    await io.sleep(READY_POLL_MS)
  }
  return null
}

async function waitForQuiet(ptyId: string, io: ResumeIo): Promise<void> {
  const deadline = io.now() + AGENT_READY_TIMEOUT_MS
  while (io.now() < deadline) {
    if (io.now() - (io.lastIoAt(ptyId) ?? 0) >= AGENT_READY_QUIET_MS) return
    await io.sleep(READY_POLL_MS)
  }
}

/** Sends the message to each agent in turn; one that fails does not stop the others. */
export async function resumeAgents(
  targets: WorkingAgentRef[],
  message: string,
  io: ResumeIo = DEFAULT_IO,
  onProgress: (target: WorkingAgentRef, status: ResumeStatus) => void = () => {},
): Promise<ResumeOutcome> {
  let sent = 0
  for (const target of targets) {
    const delivered = await resumeOne(target, message, io, onProgress)
    onProgress(target, delivered ? 'sent' : 'failed')
    if (delivered) sent += 1
  }
  return { sent, failed: targets.length - sent }
}

async function resumeOne(
  target: WorkingAgentRef,
  message: string,
  io: ResumeIo,
  onProgress: (target: WorkingAgentRef, status: ResumeStatus) => void,
): Promise<boolean> {
  if (!io.exists(target)) return false
  onProgress(target, 'sending')
  io.focus(target)
  const ready = await waitForInput(target, io)
  if (!ready) return false
  await waitForQuiet(ready.ptyId, io)
  try {
    await ready.input.submit(message)
    return true
  } catch (error) {
    console.warn('[crash-resume] could not resume an agent:', error)
    return false
  }
}
