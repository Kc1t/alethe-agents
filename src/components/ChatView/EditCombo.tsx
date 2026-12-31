import { Settings2 } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { commandContributions, runCommand, useContributions } from '../../lib/plugins'
import { useChatStore } from '../../stores/chatStore'
import styles from './ModelTrail.module.css'

/** The command with which the plugin of Freeway opens a combo. */
const EDIT_COMMAND = 'freeway.editCombo'

/**
 * Opens a combo in its plugin, or the one in use when it is gone. Out of sight until the pointer or
 * the focus gets there. Nothing while the plugin is off, or too old to have the command.
 */
export function EditCombo({ name }: { name?: string }) {
  const t = useT()
  const id = useChatStore((s) => s.openCodeFreeway?.combos.find((combo) => combo.name === name)?.id)
  const canEdit = useContributions(commandContributions).some(
    (command) => command.id === EDIT_COMMAND,
  )
  if (!name || !canEdit) return null
  return (
    <button
      type="button"
      className={styles.edit}
      title={t('chatMode.trail.edit')}
      aria-label={t('chatMode.trail.edit')}
      onClick={() => void runCommand(EDIT_COMMAND, id)}
    >
      <Settings2 size={12} />
    </button>
  )
}
