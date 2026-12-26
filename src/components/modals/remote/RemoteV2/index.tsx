import { Plus, Smartphone } from 'lucide-react'

import { useT } from '../../../../lib/i18n'
import {
  type RemoteV2Info,
  remoteV2Pairing,
  revokeRemoteV2Device,
  setRemoteV2Enabled,
} from '../../../../lib/tauri'
import { Button } from '../../../ui/Button'
import { Switch } from '../../../ui/Switch'
import { PairingConfirm } from './PairingConfirm'
import { PairingOffer } from './PairingOffer'
import styles from './RemoteV2Section.module.css'
import { TrustedDevices } from './TrustedDevices'
import { useRemoteV2Info } from './useRemoteV2Info'

type Translate = ReturnType<typeof useT>
type Tone = 'on' | 'off' | 'wait' | 'error'

function accessStatus(info: RemoteV2Info | null, t: Translate): { tone: Tone; label: string } {
  if (info?.running) return { tone: 'on', label: t('remote.v2.statusOn') }
  if (info?.enabled && info.error && !info.starting) {
    return { tone: 'error', label: t('remote.v2.statusFailed') }
  }
  if (info?.enabled) return { tone: 'wait', label: t('remote.v2.statusStarting') }
  return { tone: 'off', label: t('remote.v2.statusOff') }
}

/**
 * Remote access for the Alethe phone app (contract v2), as one card: its switch, then the phones
 * with pairing inline (a QR code or a typed code, confirmed by four words). Separate from v1.
 */
export function RemoteV2Section() {
  const t = useT()
  const { info, now, error, busy, run } = useRemoteV2Info()
  const enabled = info?.enabled === true
  const status = accessStatus(info, t)
  const running = info?.running === true ? info : null
  const request = running?.request ?? null
  const pairing = running?.pairing ?? null

  return (
    <section className={styles.section} data-setting-id="remote-phone" tabIndex={-1}>
      <div className={styles.head}>
        <h2>{t('remote.v2.title')}</h2>
        <p>{t('remote.v2.desc')}</p>
      </div>

      <div className={styles.card}>
        <div className={styles.row}>
          <span className={styles.tile} data-on={running !== null}>
            <Smartphone size={18} />
          </span>
          <div className={styles.copy}>
            <strong>{t('remote.v2.accessTitle')}</strong>
            <span className={styles.status} data-tone={status.tone}>
              <span className={styles.dot} aria-hidden="true" />
              {status.label}
            </span>
          </div>
          <Switch
            checked={enabled}
            label={t('remote.v2.accessTitle')}
            disabled={busy || info === null}
            onChange={(next) => void run(() => setRemoteV2Enabled(next))}
          />
        </div>

        {status.tone === 'error' && info?.error ? (
          <p className={styles.note} data-tone="error">
            {t('remote.v2.startError', { error: info.error })}
          </p>
        ) : null}

        {running ? (
          <>
            <div className={styles.listHead}>
              <span className={styles.label}>{t('remote.v2.phonesTitle')}</span>
              {running.devices.length > 0 ? (
                <span className={styles.count}>{running.devices.length}</span>
              ) : null}
              {request ? null : pairing ? (
                <span className={styles.waiting}>
                  <span className={styles.dot} data-tone="wait" aria-hidden="true" />
                  {t('remote.v2.waiting')}
                </span>
              ) : (
                <Button
                  className={styles.pair}
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => remoteV2Pairing({ kind: 'open' }))}
                >
                  <Plus size={13} />
                  {t('remote.v2.pairAction')}
                </Button>
              )}
            </div>

            {request || pairing ? (
              <div className={styles.grow}>
                <div>
                  {request ? (
                    <PairingConfirm
                      request={request}
                      busy={busy}
                      onAnswer={(approve) =>
                        void run(() =>
                          remoteV2Pairing({ kind: approve ? 'approve' : 'reject', id: request.id }),
                        )
                      }
                    />
                  ) : pairing ? (
                    <PairingOffer
                      pairing={pairing}
                      now={now}
                      busy={busy}
                      onCancel={() => void run(() => remoteV2Pairing({ kind: 'close' }))}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}

            <TrustedDevices
              devices={running.devices}
              now={now}
              busy={busy}
              onRevoke={(id) => void run(() => revokeRemoteV2Device(id))}
            />

            {running.unsavedRemovals.length > 0 ? (
              <div className={styles.note} data-tone="wait" role="status">
                <p>{t('remote.v2.removalUnsaved')}</p>
                {/* The phones chose these names: they stay apart from the app's sentence. */}
                <ul className={styles.names}>
                  {running.unsavedRemovals.map((name, index) => (
                    <li key={`${index}-${name}`}>{name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {error ? <p className={styles.error}>{t('remote.v2.actionFailed', { error })}</p> : null}
    </section>
  )
}
