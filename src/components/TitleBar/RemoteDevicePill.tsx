import { Smartphone } from 'lucide-react'
import { type MutableRefObject, useState } from 'react'

import { usePolling } from '../../hooks/usePolling'
import { useT } from '../../lib/i18n'
import { remoteControlInfo } from '../../lib/tauri'
import { useUiStore } from '../../stores/uiStore'
import styles from './RemoteDevicePill.module.css'

const REMOTE_CONTROL_POLL_INTERVAL_MS = 2_000

type Props = {
  /** Whether the window is focused and visible; polling skips its work otherwise. */
  activeRef: MutableRefObject<boolean>
}

/** Shows that Remote Control is on and how many devices are connected; opens its settings. */
export function RemoteDevicePill({ activeRef }: Props) {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)
  const [remoteConnectedDevices, setRemoteConnectedDevices] = useState(0)
  const [remoteBackendEnabled, setRemoteBackendEnabled] = useState(false)
  const remoteConnectedLabel =
    remoteConnectedDevices > 0
      ? t(
          remoteConnectedDevices === 1
            ? 'remote.topbarDeviceConnected'
            : 'remote.topbarDevicesConnected',
          { count: remoteConnectedDevices },
        )
      : t('remote.topbarEnabledIdle')

  usePolling(async (isCancelled) => {
    if (!activeRef.current) return
    try {
      const info = await remoteControlInfo()
      if (!isCancelled()) {
        setRemoteConnectedDevices(info.connected_devices)
        setRemoteBackendEnabled(info.enabled)
      }
    } catch {
      if (!isCancelled()) {
        setRemoteConnectedDevices(0)
        setRemoteBackendEnabled(false)
      }
    }
  }, REMOTE_CONTROL_POLL_INTERVAL_MS)

  return remoteBackendEnabled ? (
    <button
      type="button"
      className={
        remoteConnectedDevices > 0
          ? styles.remoteDevicePill
          : `${styles.remoteDevicePill} ${styles.remoteDevicePillIdle}`
      }
      onClick={() => openModal('remoteControl')}
      title={remoteConnectedLabel}
      aria-label={remoteConnectedLabel}
    >
      <Smartphone size={12} />
      <span>{remoteConnectedLabel}</span>
    </button>
  ) : null
}
