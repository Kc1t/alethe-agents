import { useT } from '../../lib/i18n'
import styles from './NewTerminalModal.module.css'

/** The inline line that says why the last submit failed. */
export function SubmitError({ error }: { error: string | null }) {
  const t = useT()
  if (!error) return null
  return (
    <p className={styles.submitError} role="alert">
      {t('term.openFailed', { reason: error })}
    </p>
  )
}
