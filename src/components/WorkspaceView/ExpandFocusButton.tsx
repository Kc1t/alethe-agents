import { Expand } from 'lucide-react'

import { toggleExpandFocusedPane, useEmphasizedPaneId } from '../../hooks/useFocusEmphasis'
import { useT } from '../../lib/i18n'
import styles from './ExpandFocusButton.module.css'

// Only the expanded pane shows it, lit, so the mode can be turned off from the pane itself
export function ExpandFocusButton({
  terminalId,
  className,
  size = 12,
}: {
  terminalId: string
  className: string
  size?: number
}) {
  const t = useT()
  const expanded = useEmphasizedPaneId() === terminalId
  if (!expanded) return null
  const label = t('ui.terminal.stopExpanding')
  return (
    <button
      type="button"
      className={`${className} ${styles.lit}`}
      aria-pressed="true"
      onClick={toggleExpandFocusedPane}
      title={label}
      aria-label={label}
    >
      <Expand size={size} />
    </button>
  )
}
