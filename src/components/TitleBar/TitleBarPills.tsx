import { useRouter9Runtime } from '../../hooks/useRouter9Runtime'
import { useT } from '../../lib/i18n'
import { router9IsUp } from '../../lib/router9'
import { useUiStore } from '../../stores/uiStore'
import { memoryPressure } from './memoryPressure'
import styles from './TitleBar.module.css'

export function MemoryPillButton({ ramMb }: { ramMb: number }) {
  const memoryStats = useUiStore((s) => s.memoryStats)
  const openModal = useUiStore((s) => s.openModal_)
  const t = useT()
  const availableMb = memoryStats?.system_available_mb ?? 16384

  let pressureClass = ''
  const pressure = memoryPressure(availableMb)
  if (pressure === 'critical') {
    pressureClass = styles.ramPressureCritical
  } else if (pressure === 'high') {
    pressureClass = styles.ramPressureHigh
  } else if (pressure === 'medium') {
    pressureClass = styles.ramPressureMedium
  } else if (pressure === 'low') {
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
  const up = router9IsUp(status)
  const external = Boolean(status?.externalRunning)
  return (
    <button
      type="button"
      className={`${styles.ramPill} ${up ? '' : styles.ramPressureMedium}`}
      title={
        external
          ? t('router9.runningExternally')
          : up
            ? t('router9.pillStop')
            : t('router9.pillStart')
      }
      disabled={busy || external}
      onClick={() => void (up ? stop() : start()).catch(() => undefined)}
    >
      9router {up ? t('router9.pillOn') : t('router9.pillOff')}
    </button>
  )
}
