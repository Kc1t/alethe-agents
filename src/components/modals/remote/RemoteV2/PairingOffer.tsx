import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { type RemoteV2Pairing, writeClipboardText } from '../../../../lib/tauri'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import styles from './PairingOffer.module.css'
import { REMOTE_V2_COPY_FEEDBACK_MS, REMOTE_V2_PAIRING_WINDOW_MS } from './remoteV2.constants'
import { formatCountdown } from './remoteV2.format'

type PairingOfferProps = {
  pairing: RemoteV2Pairing
  now: number
  busy: boolean
  onCancel: () => void
}

/** An open pairing window, inline in the card: the QR code, the typed code and the time it has left. */
export function PairingOffer({ pairing, now, busy, onCancel }: PairingOfferProps) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const left = Math.max(0, pairing.expiresAt - now)
  const time = formatCountdown(left / 1000)
  const share = Math.min(100, (left / REMOTE_V2_PAIRING_WINDOW_MS) * 100)

  const copy = async (code: string) => {
    try {
      await writeClipboardText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), REMOTE_V2_COPY_FEEDBACK_MS)
    } catch {
      // The OS can deny the clipboard; the code stays on screen to type by hand.
    }
  }

  return (
    <div className={styles.offer}>
      <img
        className={styles.qr}
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(pairing.qrSvg)}`}
        alt={t('remote.v2.qrAlt')}
      />
      <div className={styles.side}>
        <span className={styles.lead}>{t('remote.v2.scanLead')}</span>
        {pairing.code ? (
          <div>
            <span className={styles.or}>{t('remote.v2.codeLabel')}</span>
            <div className={styles.codeRow}>
              <code className={styles.code}>{pairing.code}</code>
              <IconButton
                size="sm"
                type="button"
                aria-label={copied ? t('remote.v2.codeCopied') : t('remote.v2.copyCode')}
                title={copied ? t('remote.v2.codeCopied') : t('remote.v2.copyCode')}
                onClick={() => void copy(pairing.code ?? '')}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </IconButton>
            </div>
          </div>
        ) : (
          <span className={styles.or}>{t('remote.v2.noCode')}</span>
        )}
        <div className={styles.foot}>
          <div
            className={styles.timer}
            role="timer"
            aria-label={t('remote.v2.expiresIn', { time })}
          >
            <span className={styles.bar}>
              <i style={{ width: `${share}%` }} />
            </span>
            <span className={styles.time}>{time}</span>
          </div>
          <Button size="sm" type="button" disabled={busy} onClick={onCancel}>
            {t('remote.v2.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
