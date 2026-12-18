import { useT } from '../../../lib/i18n'
import styles from './WslHint.module.css'

/** Tells the user that a path runs inside a WSL distro. */
export function WslHint({ distro }: { distro: string }) {
  const t = useT()
  return <span className={styles.wslHint}>{t('crud.wslHint', { distro })}</span>
}
