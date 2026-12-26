import { QrCode } from 'lucide-react'
import type { ReactNode } from 'react'

import { useT } from '../../../../lib/i18n'
import { requestRemoteControlPreference } from '../../../../lib/remote/remoteControlConsent'
import {
  closeRemoteControlPairing,
  openRemoteControlPairing,
  remoteControlRevoke,
  revokeRemoteControlDevice,
} from '../../../../lib/tauri'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Button } from '../../../ui/Button'
import { Dropdown } from '../../../ui/Dropdown'
import { Switch } from '../../../ui/Switch'
import { RemotePairingQr } from '../RemotePairingQr'
import styles from './LegacySettings.module.css'
import { REMOTE_LEGACY_MAX_DEVICES, REMOTE_LEGACY_SESSION_OPTIONS } from './remoteLegacy.constants'
import type { RemoteControlState } from './useRemoteControlInfo'

type Translate = ReturnType<typeof useT>

function sessionLabel(t: Translate, value: number): string {
  if (value === 900) return t('remote.session900')
  if (value === 86400) return t('remote.session86400')
  return t('remote.session3600')
}

type RowProps = { title: string; caption?: ReactNode; mono?: boolean; children: ReactNode }

function Row({ title, caption, mono = false, children }: RowProps) {
  return (
    <div className={styles.set}>
      <div className={styles.copy}>
        <strong>{title}</strong>
        {caption ? <span className={mono ? styles.mono : undefined}>{caption}</span> : null}
      </div>
      {children}
    </div>
  )
}

/** Every v1 control, one row each: the service, pairing, reach, limits, input and devices. */
export function LegacySettings({ state }: { state: RemoteControlState }) {
  const t = useT()
  const preferences = useProjectsStore((store) => store.preferences)
  const setPreferences = useProjectsStore((store) => store.setPreferences)
  const { info, tailscale, error, busy, update } = state
  const enabled = info?.enabled === true
  const pairingOpen = info?.pairing_open === true
  const devices = info?.devices ?? []
  const readOnly = preferences.remoteReadOnly

  const address = !enabled
    ? t('remote.legacy.serviceOff')
    : info?.connected_devices
      ? info.http_url
      : t('remote.hiddenAddressPlaceholder')

  return (
    <>
      <div className={styles.card}>
        <Row title={t('remote.legacy.service')} caption={address} mono={enabled}>
          <Switch
            checked={enabled}
            label={t('remote.legacy.serviceLabel')}
            disabled={busy}
            onChange={() =>
              requestRemoteControlPreference(
                !preferences.remoteEnabled,
                preferences,
                setPreferences,
                t,
              )
            }
          />
        </Row>

        {enabled ? (
          <Row
            title={t('remote.legacy.pairing')}
            caption={
              pairingOpen && !(info?.qr_svg && info.pairing_url)
                ? t('remote.pairingCountdown', { seconds: String(info?.pairing_expires_in ?? 0) })
                : t('remote.legacy.pairingHint')
            }
          >
            <Button
              size="sm"
              type="button"
              disabled={busy}
              onClick={() =>
                void update(pairingOpen ? closeRemoteControlPairing : openRemoteControlPairing)
              }
            >
              <QrCode size={13} />
              {pairingOpen ? t('remote.legacy.pairingClose') : t('remote.legacy.pairingOpen')}
            </Button>
          </Row>
        ) : null}

        {pairingOpen && info?.qr_svg && info.pairing_url ? (
          <div className={styles.qr}>
            <RemotePairingQr
              qrSvg={info.qr_svg}
              pairingUrl={info.pairing_url}
              expiresIn={info.pairing_expires_in}
            />
          </div>
        ) : null}

        <Row
          title={t('remote.reachTitle')}
          caption={
            preferences.remoteUseTailscale
              ? t('remote.legacy.reachTailscaleNote')
              : t('remote.legacy.reachLanNote')
          }
        >
          <Dropdown
            rootClassName={styles.select}
            className={styles.trigger}
            value={preferences.remoteUseTailscale ? 'tailscale' : 'lan'}
            onChange={(value) => setPreferences({ remoteUseTailscale: value === 'tailscale' })}
            disabled={busy}
            ariaLabel={t('remote.reachTitle')}
            options={[
              { value: 'lan', label: t('remote.reachLan') },
              {
                value: 'tailscale',
                label: tailscale?.available
                  ? t('remote.reachTailscale')
                  : t('remote.legacy.tailscaleMissing'),
                disabled: tailscale?.available !== true,
              },
            ]}
          />
        </Row>

        <Row title={t('remote.maxDevices')}>
          <Dropdown
            rootClassName={styles.select}
            className={styles.trigger}
            value={String(preferences.remoteMaxDevices)}
            onChange={(value) => setPreferences({ remoteMaxDevices: Number(value) })}
            disabled={busy}
            ariaLabel={t('remote.maxDevices')}
            options={REMOTE_LEGACY_MAX_DEVICES.map((value) => ({
              value: String(value),
              label: String(value),
            }))}
          />
        </Row>

        <Row title={t('remote.sessionExpiry')}>
          <Dropdown
            rootClassName={styles.select}
            className={styles.trigger}
            value={String(preferences.remoteSessionExpirySecs)}
            onChange={(value) => setPreferences({ remoteSessionExpirySecs: Number(value) })}
            disabled={busy}
            ariaLabel={t('remote.sessionExpiry')}
            options={REMOTE_LEGACY_SESSION_OPTIONS.map((value) => ({
              value: String(value),
              label: sessionLabel(t, value),
            }))}
          />
        </Row>

        <Row title={t('remote.readOnly')}>
          <Switch
            checked={readOnly}
            label={t('remote.readOnly')}
            disabled={busy}
            onChange={(next) => setPreferences({ remoteReadOnly: next })}
          />
        </Row>

        <Row title={t('remote.legacy.shellInput')}>
          <Switch
            checked={preferences.remoteAllowShellInput}
            label={t('remote.legacy.shellInput')}
            disabled={busy || readOnly}
            onChange={(next) => setPreferences({ remoteAllowShellInput: next })}
          />
        </Row>

        <Row
          title={t('remote.legacy.devices')}
          caption={
            devices.length
              ? t('remote.legacy.deviceCount', { count: String(devices.length) })
              : t('remote.legacy.noDevices')
          }
        >
          <Button
            size="sm"
            type="button"
            disabled={busy || devices.length === 0}
            onClick={() => void update(remoteControlRevoke)}
          >
            {t('remote.legacy.revokeAll')}
          </Button>
        </Row>

        {devices.map((device) => (
          <div className={styles.device} key={device.id}>
            <span className={styles.dot} data-online={device.online} aria-hidden="true" />
            <div className={styles.copy}>
              <strong>{device.name}</strong>
              <span>
                {device.address} ·{' '}
                {device.online ? t('remote.deviceOnline') : t('remote.deviceOffline')} ·{' '}
                {t('remote.deviceExpiresAt', {
                  time: new Date(device.expires_at * 1000).toLocaleTimeString(),
                })}
              </span>
            </div>
            <Button
              size="sm"
              variant="danger-quiet"
              type="button"
              disabled={busy}
              onClick={() => void update(() => revokeRemoteControlDevice(device.id))}
            >
              {t('remote.revokeDevice')}
            </Button>
          </div>
        ))}
      </div>

      <p className={styles.hint}>{t('remote.legacy.shareHint')}</p>
      {error ? <p className={styles.error}>{error}</p> : null}
    </>
  )
}
