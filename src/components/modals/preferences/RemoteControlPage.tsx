import { Smartphone, Wifi, WifiOff } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { requestRemoteControlPreference } from '../../../lib/remoteControlConsent'
import {
  closeRemoteControlPairing,
  openRemoteControlPairing,
  type RemoteControlInfo,
  remoteControlInfo,
  remoteControlRevoke,
  remoteControlTailscaleStatus,
  revokeRemoteControlDevice,
  type TailscaleStatus,
} from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import controls from '../controls.module.css'
import { RemoteControlSettingsFields } from '../RemoteControlSettingsFields'
import { RemotePairingQr } from '../RemotePairingQr'
import { SettingsSection } from './primitives'
import styles from './RemoteControlPage.module.css'

const REACH_PARTS: Array<'reach' | 'security'> = ['reach']
const SECURITY_PARTS: Array<'reach' | 'security'> = ['security']

export function RemoteControlPage() {
  const t = useT()
  const preferences = useProjectsStore((state) => state.preferences)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const [info, setInfo] = useState<RemoteControlInfo | null>(null)
  const [tailscale, setTailscale] = useState<TailscaleStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const next = await remoteControlInfo()
      setInfo((current) =>
        current && JSON.stringify(current) === JSON.stringify(next) ? current : next,
      )
      setError(null)
    } catch (value) {
      setError(String(value))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 1000)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    const check = () =>
      void remoteControlTailscaleStatus()
        .then(setTailscale)
        .catch(() => undefined)
    check()
    // Spawns the Tailscale CLI on every tick — a slower poll than the info
    // refresh above is deliberate, not an oversight.
    const timer = window.setInterval(check, 5000)
    return () => window.clearInterval(timer)
  }, [])

  const update = async (operation: () => Promise<RemoteControlInfo>) => {
    setBusy(true)
    try {
      setInfo(await operation())
      setError(null)
    } catch (value) {
      setError(String(value))
    } finally {
      setBusy(false)
    }
  }

  const enabled = info?.enabled === true
  const pairingOpen = info?.pairing_open === true
  const hasPairingCredentials = Boolean(pairingOpen && info?.qr_svg && info.pairing_url)

  return (
    <>
      <SettingsSection
        id="remote-tutorial"
        title={t('remote.tutorialTitle')}
        description={t('remote.tutorialDesc')}
      >
        <ol className={styles.tutorialList}>
          <li>{t('remote.tutorialStep1')}</li>
          <li>{t('remote.tutorialStep2')}</li>
          <li>{t('remote.tutorialStep3')}</li>
          <li>{t('remote.tutorialStep4')}</li>
          <li>{t('remote.tutorialStep5')}</li>
        </ol>
      </SettingsSection>

      <SettingsSection
        id="remote-status"
        title={t('remote.settingsStatusTitle')}
        description={t('remote.settingsStatusDesc')}
      >
        <div className={styles.statusCard} data-enabled={enabled}>
          <span className={styles.statusIcon}>
            {enabled ? <Wifi size={18} /> : <WifiOff size={18} />}
          </span>
          <div>
            <strong>{enabled ? t('remote.statusOn') : t('remote.statusOff')}</strong>
            <p>
              {enabled
                ? info?.connected_devices
                  ? info.http_url
                  : t('remote.hiddenAddressPlaceholder')
                : t('remote.disabledDescription')}
            </p>
          </div>
          <button
            type="button"
            className={`${controls.btn} ${enabled ? controls.btnDanger : controls.btnPrimary}`}
            onClick={() =>
              requestRemoteControlPreference(
                !preferences.remoteEnabled,
                preferences,
                setPreferences,
                t,
              )
            }
            disabled={busy}
          >
            {enabled ? t('remote.disable') : t('remote.enable')}
          </button>
        </div>
        <p className={styles.startupNote}>{t('remote.startupNote')}</p>
      </SettingsSection>

      <SettingsSection
        id="remote-reach"
        title={t('remote.reachTitle')}
        description={t('remote.reachDesc')}
      >
        <RemoteControlSettingsFields
          t={t}
          preferences={preferences}
          setPreferences={setPreferences}
          info={info}
          tailscale={tailscale}
          busy={busy}
          parts={REACH_PARTS}
        />
      </SettingsSection>

      {enabled ? (
        <SettingsSection
          id="remote-pairing"
          title={t('remote.pairingTitle')}
          description={t('remote.pairingDesc')}
        >
          <div className={styles.statusCard} data-enabled={pairingOpen}>
            <span className={styles.statusIcon}>
              <Smartphone size={18} />
            </span>
            <div>
              <strong>{pairingOpen ? t('remote.pairingOpen') : t('remote.pairingClosed')}</strong>
              <p>
                {pairingOpen && !hasPairingCredentials
                  ? t('remote.pairingCountdown', { seconds: String(info?.pairing_expires_in ?? 0) })
                  : pairingOpen
                    ? null
                    : t('remote.pairingClosedHint')}
              </p>
            </div>
            <button
              type="button"
              className={`${controls.btn} ${pairingOpen ? '' : controls.btnPrimary}`}
              onClick={() =>
                void update(pairingOpen ? closeRemoteControlPairing : openRemoteControlPairing)
              }
              disabled={busy}
            >
              {pairingOpen ? t('remote.pairingClose') : t('remote.pairingOpenAction')}
            </button>
          </div>
          {pairingOpen && info?.qr_svg && info.pairing_url ? (
            <div className={styles.pairingCredentials}>
              <RemotePairingQr
                qrSvg={info.qr_svg}
                pairingUrl={info.pairing_url}
                expiresIn={info.pairing_expires_in}
              />
            </div>
          ) : null}
        </SettingsSection>
      ) : null}

      <SettingsSection
        id="remote-security"
        title={t('remote.settingsSecurityTitle')}
        description={t('remote.settingsSecurityDesc')}
      >
        <RemoteControlSettingsFields
          t={t}
          preferences={preferences}
          setPreferences={setPreferences}
          info={info}
          tailscale={tailscale}
          busy={busy}
          parts={SECURITY_PARTS}
        />
      </SettingsSection>

      <SettingsSection
        id="remote-devices"
        title={t('remote.connectedDevices')}
        description={t('remote.settingsDevicesDesc')}
      >
        <div className={styles.deviceList}>
          {info?.devices.length ? (
            info.devices.map((device) => (
              <div className={styles.device} key={device.id}>
                <span className={styles.deviceIcon}>
                  <Smartphone size={16} />
                </span>
                <div className={styles.deviceCopy}>
                  <strong>{device.name}</strong>
                  <span>
                    {device.address} ·{' '}
                    {device.online ? t('remote.deviceOnline') : t('remote.deviceOffline')} ·{' '}
                    {t('remote.deviceExpiresAt', {
                      time: new Date(device.expires_at * 1000).toLocaleTimeString(),
                    })}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${controls.btn} ${controls.btnDanger}`}
                  onClick={() => void update(() => revokeRemoteControlDevice(device.id))}
                  disabled={busy}
                >
                  {t('remote.revokeDevice')}
                </button>
              </div>
            ))
          ) : (
            <p className={styles.empty}>{t('remote.noDevices')}</p>
          )}
        </div>
        {info?.devices.length ? (
          <button
            type="button"
            className={`${controls.btn} ${controls.btnDanger}`}
            onClick={() => void update(remoteControlRevoke)}
            disabled={busy}
          >
            {t('remote.revokeAll')}
          </button>
        ) : null}
      </SettingsSection>

      {error ? <p className={styles.error}>{error}</p> : null}
    </>
  )
}
