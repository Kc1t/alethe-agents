import { getLocale, translate } from '../i18n'
import { notifyAgentDone } from '../platform/notifications'
import { pathSegments } from '../platform/paths'
import type { AgentType } from '../types'
import { agentLabel as providerAgentLabel } from './agentProviders'

const UNANSWERED_MS = 60_000
const RESPONSE_IDLE_MS = 4500
const MIN_RESPONSE_MS = 700
const ECHO_GRACE_MS = 350
const MIN_OUTPUT_CHARS_AFTER_ECHO = 12
// While working, output only moves the completion deadline. A chunk this close to the last one
// counted can move it by less than this, so it is not inspected at all.
const WORKING_OUTPUT_SAMPLE_MS = 200

type MonitorState = 'idle' | 'armed' | 'working'

type SharedMonitor = {
  monitor: AgentCompletionMonitor
  // In acquisition order; the first one feeds output, since every holder hears the same PTY events.
  leases: AgentCompletionLease[]
}

const shared = new Map<string, SharedMonitor>()

/** Keyboard or plugin input for a PTY, delivered once to its shared monitor. */
export function recordAgentInput(ptyId: string, data: string): void {
  shared.get(ptyId)?.monitor.handleInput(data)
}

/** A prompt submitted programmatically (no Enter keystroke reaches the monitor). */
export function armAgentSubmit(ptyId: string, prompt: string): void {
  shared.get(ptyId)?.monitor.armForSubmit(prompt)
}

export type AgentCompletionMonitorOptions = {
  ptyId: string
  agent: Exclude<AgentType, 'shell'>
  label?: string
  cwd?: string | null
  onStatusChange?: (status: 'working' | 'waiting') => void
  onComplete?: () => void

  notifyOnComplete?: boolean
}

export type AgentCompletionSubscriber = Omit<AgentCompletionMonitorOptions, 'ptyId'>

/**
 * One holder's share of a PTY's monitor. Every holder hears status changes and completion; only
 * the first live holder's output is inspected, so each chunk is scanned once however many listen.
 */
export class AgentCompletionLease {
  private released = false

  constructor(
    private readonly entry: SharedMonitor,
    readonly subscriber: AgentCompletionSubscriber,
  ) {}

  handleOutput(chunk: string): void {
    if (this.released || this.entry.leases[0] !== this) return
    this.entry.monitor.handleOutput(chunk)
  }

  handleInput(data: string): void {
    if (!this.released) this.entry.monitor.handleInput(data)
  }

  armForSubmit(prompt: string): void {
    if (!this.released) this.entry.monitor.armForSubmit(prompt)
  }

  dispose(): void {
    if (this.released) return
    this.released = true
    const index = this.entry.leases.indexOf(this)
    if (index >= 0) this.entry.leases.splice(index, 1)
    if (this.entry.leases.length > 0) return
    this.entry.monitor.dispose()
    for (const [ptyId, entry] of shared) {
      if (entry === this.entry) shared.delete(ptyId)
    }
  }
}

/**
 * Joins the PTY's shared completion monitor, creating it on first use. The pane and the activity
 * tracker both watch agent PTYs; sharing keeps one state machine and one scan per chunk, and lets
 * input recorded by PTY id reach the monitor that every holder hears.
 */
export function acquireAgentCompletionMonitor(
  options: AgentCompletionMonitorOptions,
): AgentCompletionLease {
  const { ptyId, ...subscriber } = options
  let entry = shared.get(ptyId)
  if (!entry) {
    const leases: AgentCompletionLease[] = []
    const monitor = new AgentCompletionMonitor({
      ptyId,
      agent: options.agent,
      notifyOnComplete: false,
      onStatusChange: (status) => {
        for (const lease of [...leases]) lease.subscriber.onStatusChange?.(status)
      },
      onComplete: () => {
        const holders = [...leases]
        for (const lease of holders) lease.subscriber.onComplete?.()
        const notifier = holders.find((lease) => lease.subscriber.notifyOnComplete !== false)
        if (notifier) notifyCompletion(notifier.subscriber)
      },
    })
    entry = { monitor, leases }
    shared.set(ptyId, entry)
  }
  const lease = new AgentCompletionLease(entry, subscriber)
  entry.leases.push(lease)
  return lease
}

export class AgentCompletionMonitor {
  private state: MonitorState = 'idle'
  private inputLine = ''
  private submittedPrompt = ''
  private submittedAt = 0
  private outputChars = 0
  private lastOutputAt = 0
  private idleTimer: number | null = null
  private disposed = false

  constructor(private readonly options: AgentCompletionMonitorOptions) {}

  handleInput(data: string): void {
    if (this.disposed) return
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const prompt = this.inputLine.trim()
        this.inputLine = ''
        if (prompt.length > 0) this.arm(prompt)
      } else if (ch === '\b' || ch === '\x7f') {
        this.inputLine = this.inputLine.slice(0, -1)
      } else if (ch >= ' ') {
        this.inputLine += ch
      }
    }
  }

  armForSubmit(prompt: string): void {
    if (this.disposed) return
    const trimmed = prompt.trim()
    if (trimmed) this.arm(trimmed)
  }

  handleOutput(chunk: string): void {
    if (this.disposed || this.state === 'idle') return

    const now = Date.now()
    if (this.state === 'working' && now - this.lastOutputAt < WORKING_OUTPUT_SAMPLE_MS) return

    const text = stripTerminalControls(chunk).trim()
    if (!text) return

    if (this.state === 'working') {
      this.lastOutputAt = now
      return
    }

    if (this.isLikelyImmediateEcho(text)) return

    this.outputChars += text.length
    if (this.outputChars >= MIN_OUTPUT_CHARS_AFTER_ECHO) {
      this.state = 'working'
      this.lastOutputAt = now
      this.options.onStatusChange?.('working')
      this.scheduleCompletion(RESPONSE_IDLE_MS)
    }
  }

  dispose(): void {
    this.disposed = true
    this.clearIdleTimer()
  }

  private arm(prompt: string): void {
    this.clearIdleTimer()
    // Nothing came back: the Enter was lost, and the agent must not look busy for ever.
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null
      if (this.disposed || this.state !== 'armed') return
      this.state = 'idle'
      this.options.onStatusChange?.('waiting')
    }, UNANSWERED_MS)
    this.state = 'armed'
    this.submittedPrompt = prompt
    this.submittedAt = Date.now()
    this.outputChars = 0
    this.options.onStatusChange?.('working')
  }

  private isLikelyImmediateEcho(text: string): boolean {
    if (Date.now() - this.submittedAt > ECHO_GRACE_MS) return false
    return this.submittedPrompt.length > 0 && text.includes(this.submittedPrompt)
  }

  // One timer per quiet period: output while working only moves `lastOutputAt`, and the timer
  // re-arms itself for whatever is left until the deadline.
  private scheduleCompletion(delayMs: number): void {
    this.clearIdleTimer()
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null
      if (this.disposed || this.state !== 'working') return
      const quietFor = Date.now() - this.lastOutputAt
      if (quietFor < RESPONSE_IDLE_MS) {
        this.scheduleCompletion(RESPONSE_IDLE_MS - quietFor)
        return
      }
      if (Date.now() - this.submittedAt < MIN_RESPONSE_MS) return

      this.state = 'idle'
      this.options.onStatusChange?.('waiting')
      this.options.onComplete?.()
      if (this.options.notifyOnComplete !== false) notifyCompletion(this.options)
    }, delayMs)
  }

  private clearIdleTimer(): void {
    if (this.idleTimer === null) return
    window.clearTimeout(this.idleTimer)
    this.idleTimer = null
  }
}

function notifyCompletion(options: AgentCompletionSubscriber): void {
  void notifyAgentDone(
    translate(getLocale(), 'notif.agentDoneTitle', { agent: agentLabel(options.agent) }),
    buildNotificationBody(options),
    { agent: options.agent },
  )
}

function buildNotificationBody(options: AgentCompletionSubscriber): string {
  const locale = getLocale()
  const label = options.label?.trim()
  const cwd = options.cwd?.trim()
  if (label && cwd)
    return translate(locale, 'notif.respondedInPath', { label, path: shortPath(cwd) })
  if (label) return translate(locale, 'notif.responded', { label })
  if (cwd) return translate(locale, 'notif.responseReadyInPath', { path: shortPath(cwd) })
  return translate(locale, 'notif.responseReady')
}

function agentLabel(agent: Exclude<AgentType, 'shell'>): string {
  if (agent === 'claude') return 'Claude'
  if (agent === 'codex') return 'Codex'
  return providerAgentLabel(agent)
}

function shortPath(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, '')
  const parts = pathSegments(cleaned)
  if (parts.length <= 2) return cleaned
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`
}

function stripTerminalControls(value: string): string {
  return value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[PX^_].*?\x1b\\/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
}
