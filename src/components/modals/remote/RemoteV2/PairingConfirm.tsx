import { useT } from '../../../../lib/i18n'
import type { RemoteV2PairingRequest } from '../../../../lib/tauri'
import { Button } from '../../../ui/Button'
import styles from './PairingConfirm.module.css'
import { describePhone } from './remoteV2.format'

type PairingConfirmProps = {
  request: RemoteV2PairingRequest
  busy: boolean
  onAnswer: (approve: boolean) => void
}

/**
 * The four words the phone also shows. Pairing goes on only when the person says they match. The
 * phone chose its name and model, so they sit on a line of their own, apart from the app's text.
 */
export function PairingConfirm({ request, busy, onAnswer }: PairingConfirmProps) {
  const t = useT()
  const titleId = `remote-v2-confirm-${request.id}`
  const phone = [request.name, describePhone(request.model, request.os)].filter(Boolean).join(' · ')
  return (
    <div className={styles.confirm} role="group" aria-labelledby={titleId}>
      <div>
        <strong id={titleId} className={styles.title}>
          {t('remote.v2.confirmTitle')}
        </strong>
        <p className={styles.hint}>{t('remote.v2.confirmHint')}</p>
      </div>
      <ol className={styles.words}>
        {request.words.map((word, index) => (
          <li className={styles.word} key={`${index}-${word}`} data-index={index + 1}>
            {word}
          </li>
        ))}
      </ol>
      <div className={styles.bottom}>
        <span className={styles.phone} title={t('remote.v2.confirmPhone')}>
          {phone}
        </span>
        <Button size="sm" type="button" disabled={busy} onClick={() => onAnswer(false)}>
          {t('remote.v2.confirmReject')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          type="button"
          disabled={busy}
          onClick={() => onAnswer(true)}
        >
          {t('remote.v2.confirmApprove')}
        </Button>
      </div>
    </div>
  )
}
