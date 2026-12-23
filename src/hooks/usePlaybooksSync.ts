import { useEffect } from 'react'

import { onPlaybooksChanged } from '../lib/playbooks/changes'
import { parsePlaybooksYaml } from '../lib/playbooks/yaml'
import { orchestratorPlaybooks, orchestratorSetPlaybooks } from '../lib/tauri'

export const PLAYBOOKS_RECHECK_MS = 30_000

export function usePlaybooksSync(): void {
  useEffect(() => {
    let disposed = false
    let pushed: string | null = null

    const push = async (force: boolean) => {
      let text: string
      try {
        text = (await orchestratorPlaybooks()).text
      } catch (error) {
        console.warn('[playbooks] could not read the playbooks file:', error)
        return
      }
      if (disposed || (!force && text === pushed)) return
      let document: unknown = null
      try {
        document = parsePlaybooksYaml(text)
      } catch (error) {
        console.warn('[playbooks] the playbooks file does not parse:', error)
      }
      try {
        await orchestratorSetPlaybooks(document)
        pushed = text
      } catch (error) {
        pushed = null
        console.warn('[playbooks] could not hand the playbooks to the orchestrator:', error)
      }
    }

    void push(true)
    const unsubscribe = onPlaybooksChanged(() => void push(true))
    const onFocus = () => void push(true)
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => void push(false), PLAYBOOKS_RECHECK_MS)
    return () => {
      disposed = true
      unsubscribe()
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [])
}
