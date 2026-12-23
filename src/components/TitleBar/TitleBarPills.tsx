import { useRouter9Runtime } from '../../hooks/useRouter9Runtime'
import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import styles from './TitleBar.module.css'

export function MemoryPillButton({ ramMb }: { ramMb: number }) {
  const memoryStats = useUiStore((s) => s.memoryStats)
  const openModal = useUiStore((s) => s.openModal_)
  const t = useT()
  const availableMb = memoryStats?.system_available_mb ?? 16384

  let pressureClass = ''
  if (availableMb < 256) {
    pressureClass = styles.ramPressureCritical
  } else if (availableMb < 512) {
    pressureClass = styles.ramPressureHigh
  } else if (availableMb < 1024) {
    pressureClass = styles.ramPressureMedium
  } else if (availableMb < 2048) {
    pressureClass = styles.ramPressureLow
  }

  return (
    <button
      type="button"
      className={`${styles.ramPill} ${pressureClass}`}
      title={`${t('ui.titlebar.openMemoryAnalytics')} · ${availableMb.toFixed(0)} MB livre`}
      onClick={() => openModal('memoryAnalytics')}
    >
      {ramMb.toFixed(0)} MB
    </button>
  )
}

export function Router9PillButton() {
  const t = useT()
  const { config, status, hasInstall, busy, start, stop } = useRouter9Runtime()
  // Start/stop only applies to the local process; a remote gateway is always up.
  if (!config.enabled || config.mode === 'remote' || !hasInstall) return null
  return (
    <button
      type="button"
      className={`${styles.ramPill} ${status?.running ? '' : styles.ramPressureMedium}`}
      title={status?.running ? t('router9.pillStop') : t('router9.pillStart')}
      disabled={busy}
      onClick={() => void (status?.running ? stop() : start()).catch(() => undefined)}
    >
      9router {status?.running ? t('router9.pillOn') : t('router9.pillOff')}
    </button>
  )
}
