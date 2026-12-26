import { useT } from '../../../../lib/i18n'
import type { RemoteV2Device } from '../../../../lib/tauri'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Button } from '../../../ui/Button'
import { describePhone, formatLastSeen } from './remoteV2.format'
import styles from './TrustedDevices.module.css'

type TrustedDevicesProps = {
  devices: RemoteV2Device[]
  now: number
  busy: boolean
  onRevoke: (id: string) => void
}

/**
 * The paired phones, one compact row each. Remove shows on hover and on keyboard focus; removing a
 * phone disconnects it, and it has to pair again.
 */
export function TrustedDevices({ devices, now, busy, onRevoke }: TrustedDevicesProps) {
  const t = useT()
  const locale = useProjectsStore((state) => state.preferences.language)
  if (devices.length === 0) {
    return <p className={styles.empty}>{t('remote.v2.noDevices')}</p>
  }
  return (
    <ul className={styles.list}>
      {devices.map((device) => {
        const system = describePhone(device.model, device.os)
        return (
          <li className={styles.phone} key={device.id} data-connected={device.connected}>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.name}>
              <strong>{device.name}</strong>
              {system ? <span>{system}</span> : null}
            </span>
            <span className={styles.seen}>
              {device.connected
                ? t('remote.v2.deviceConnected')
                : t('remote.v2.deviceLastSeen', {
                    time: formatLastSeen(device.lastSeenAt, now, locale),
                  })}
            </span>
            <Button
              className={styles.remove}
              size="sm"
              variant="danger-quiet"
              type="button"
              disabled={busy}
              onClick={() => onRevoke(device.id)}
            >
              {t('remote.v2.revoke')}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
