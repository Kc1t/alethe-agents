import { useEffect } from 'react'

import { trackClaudeSessionHook } from '../lib/claudeSessionTracking'
import { onAgentHook } from '../lib/events/agentHookEvents'
import { useAgentCanvasStore } from '../stores/agentCanvasStore'

/**
 * Feeds `agentCanvasStore` from the app's own subagent hooks (SubagentStart/Stop, PreToolUse,
 * agent_events.rs) regardless of which pane is open — without this mounted somewhere always-on, the
 * orchestrator board's native-subagent branch never fills in.
 */
export function useAgentHookBridge(): void {
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    void onAgentHook((payload) => {
      if (cancelled) return
      trackClaudeSessionHook(payload)
      useAgentCanvasStore.getState().ingest(payload)
    }).then((off) => {
      if (cancelled) off()
      else unlisten = off
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])
}
