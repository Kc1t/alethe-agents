import { type MutableRefObject, useEffect, useLayoutEffect, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { notifyPlaybooksChanged } from '../../../../lib/playbooks/changes'
import { problemPlaybooks, saveLayout } from '../../../../lib/playbooks/flowView'
import {
  exportData,
  isContentEdited,
  isEdited,
  type PlaybooksState,
  toYaml,
} from '../../../../lib/playbooks/state'
import { playbooksProblems } from '../../../../lib/playbooks/validate'
import { orchestratorSavePlaybooks, type SkillPlaybooks } from '../../../../lib/tauri'
import { useUiStore } from '../../../../stores/uiStore'
import { type PlaybooksGuard } from './context'

type PlaybooksSaveOptions = {
  s: PlaybooksState
  t: ReturnType<typeof useT>
  onSaved: (file: SkillPlaybooks) => void
  bump: () => void
  guard?: MutableRefObject<PlaybooksGuard | null>
  escape: () => void
}

/** Saving the playbooks file, and the guard the settings dialog uses to save or keep edits. */
export function usePlaybooksSave({ s, t, onSaved, bump, guard, escape }: PlaybooksSaveOptions) {
  const pushToast = useUiStore((state) => state.pushToast)
  const [saving, setSaving] = useState(false)

  const canSave = () => !problemPlaybooks(s).length && !playbooksProblems(exportData(s)).length

  const save = async (): Promise<boolean> => {
    if (!canSave()) return false
    const keepLayout = () =>
      Object.values(s.workflows).forEach((w) => {
        if (w.kind === 'playbook') saveLayout(w)
      })
    if (!isContentEdited(s)) {
      keepLayout()
      s.layoutEdited = false
      bump()
      return true
    }
    setSaving(true)
    try {
      const saved = await orchestratorSavePlaybooks(toYaml(s))
      notifyPlaybooksChanged()
      Object.values(s.workflows).forEach((w) => {
        w.edited = false
      })
      keepLayout()
      s.globalEdited = false
      s.layoutEdited = false
      onSaved(saved)
      bump()
      pushToast({ title: t('playbooks.saved'), body: saved.path })
      return true
    } catch (error) {
      pushToast({ title: t('playbooks.saveFailed'), body: String(error) })
      return false
    } finally {
      setSaving(false)
    }
  }

  useLayoutEffect(() => {
    if (!guard) return
    guard.current = { dirty: () => isEdited(s), canSave, save, escape }
  })

  useEffect(() => {
    if (!guard) return
    return () => {
      guard.current = null
    }
  }, [guard])

  return { saving, canSave, save }
}
