import { useCallback, useEffect, useRef, useState } from 'react'

import { INSTALL_SHELL_ENV, installCommandLine } from '../lib/agents/agentInstall'
import {
  attachPty,
  killPty,
  listenPtyData,
  listenPtyExit,
  ptyExists,
  router9InstallCommand,
  router9Status,
  router9Stop,
  router9UninstallCommand,
  spawnPty,
} from '../lib/tauri'
import {
  acquireAgentOperation,
  type AgentInstallStatus,
  releaseAgentOperation,
  trimInstallLog,
} from './useAgentInstall'

export type Router9InstallAction = 'install' | 'uninstall'

const LOCK_KEY = 'router9'
/**
 * A run that never reports back used to sit on "installing" forever, holding the app-wide package
 * lock with it — no other install could start until the app was restarted. Long enough for a slow
 * network, short enough that the person gets a real answer.
 */
const INSTALL_TIMEOUT_MS = 10 * 60_000

export function useRouter9Install(onSettled?: () => void) {
  const [status, setStatus] = useState<AgentInstallStatus>('idle')
  const [action, setAction] = useState<Router9InstallAction | null>(null)
  const [log, setLog] = useState('')
  const ptyIdRef = useRef<string | null>(null)
  const cleanupRef = useRef<Array<() => void>>([])
  const disposedRef = useRef(false)
  const timerRef = useRef<number | null>(null)
  // Bumped by every run and by reset(), so an in-flight run can tell it was cancelled.
  const runRef = useRef(0)
  const settledRef = useRef(onSettled)
  settledRef.current = onSettled

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const teardown = useCallback(() => {
    clearTimer()
    cleanupRef.current.forEach((stop) => stop())
    cleanupRef.current = []
    const ptyId = ptyIdRef.current
    ptyIdRef.current = null
    if (ptyId) void killPty(ptyId).catch(() => undefined)
    releaseAgentOperation(LOCK_KEY)
  }, [clearTimer])

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      teardown()
    }
  }, [teardown])

  const run = useCallback(
    async (next: Router9InstallAction) => {
      if (status === 'running') return
      const token = ++runRef.current
      const stale = () => disposedRef.current || runRef.current !== token
      teardown()
      if (!acquireAgentOperation(LOCK_KEY)) return
      setLog('')
      setAction(next)
      setStatus('running')

      // Removing the package under a live process would leave an orphan holding the port.
      if (next === 'uninstall') await router9Stop().catch(() => undefined)
      if (stale()) return

      const ptyId = `router9-${next}:${Date.now()}`
      try {
        const command =
          next === 'install' ? await router9InstallCommand() : await router9UninstallCommand()
        if (stale()) return
        // The shell runs the line and ends with it, so `pty://exit` is the honest signal that the
        // run is over — see `installCommandLine`.
        const spawned = await spawnPty({
          cols: 100,
          rows: 24,
          id: ptyId,
          commandLine: installCommandLine(command),
          env: INSTALL_SHELL_ENV,
        })
        if (stale()) {
          void killPty(spawned.id).catch(() => undefined)
          return
        }
        ptyIdRef.current = spawned.id
        timerRef.current = window.setTimeout(() => {
          if (stale() || ptyIdRef.current !== spawned.id) return
          setLog((current) => trimInstallLog(`${current}\n[alethe] timed out; stopping.`))
          setStatus('failed')
          teardown()
        }, INSTALL_TIMEOUT_MS)

        // Checked after each await: a cancel meanwhile already ran teardown(), which never sees a
        // listener that registers later.
        const keep = (stop: () => void): boolean => {
          if (stale()) {
            stop()
            return false
          }
          cleanupRef.current.push(stop)
          return true
        }

        const stopData = await listenPtyData(spawned.id, (chunk) => {
          if (stale()) return
          setLog((current) => trimInstallLog(current + chunk))
        })
        if (!keep(stopData)) return
        // The command starts with the shell, so the first lines can land before the listener above
        // exists. Ask for what it already printed rather than showing a pane that looks stalled.
        void attachPty(spawned.id)
          .then((replay) => {
            if (!stale() && replay) setLog((current) => trimInstallLog(replay + current))
          })
          .catch(() => undefined)
        // `code` is null when the run ended before the exit listener existed: the outcome is read
        // off disk either way, so a missing code costs nothing.
        let settled = false
        const settle = (code: number | null) => {
          if (settled || stale()) return
          settled = true
          ptyIdRef.current = null
          clearTimer()
          releaseAgentOperation(LOCK_KEY)
          if (code !== null && code !== 0) {
            setStatus('failed')
            return
          }
          // npm exiting clean is not proof the package landed: ask the backend what is on disk.
          void router9Status()
            .then((result) => {
              if (stale()) return
              const worked =
                next === 'install' ? result.managed.installed : !result.managed.installed
              setStatus(worked ? 'success' : 'failed')
              settledRef.current?.()
            })
            .catch(() => {
              if (!stale()) setStatus('failed')
            })
        }

        const stopExit = await listenPtyExit(spawned.id, (payload) => settle(payload.code))
        if (!keep(stopExit)) return

        // The command starts with the shell, so a fast one (`npm uninstall` takes a second) can be
        // over before the listener above exists — and its exit event is emitted to nobody, leaving
        // the run stuck on "running" forever. Ask whether the PTY is still there; if it is already
        // gone, the run is done and the outcome is on disk.
        if (!(await ptyExists(spawned.id).catch(() => true))) settle(null)
      } catch (error) {
        if (stale()) return
        setLog((current) => trimInstallLog(`${current}\n${String(error)}`))
        setStatus('failed')
        teardown()
      }
    },
    [status, teardown, clearTimer],
  )

  const reset = useCallback(() => {
    runRef.current += 1
    teardown()
    setLog('')
    setAction(null)
    setStatus('idle')
  }, [teardown])

  return { status, action, log, run, reset }
}
