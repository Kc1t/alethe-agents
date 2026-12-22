import type { ReactNode } from 'react'

import { Button } from '../../components/ui/Button'
import { useT } from '../../lib/i18n'
import type { IncomingLink, OutgoingLink } from '../../lib/tauri'
import { errorKey, spacedCode } from './computers.text'
import styles from './LinkRequests.module.css'
import { useComputersStore } from './store'

/** The number is what the person came to compare, so a request never opens out of sight. */
function reveal(card: HTMLElement | null): void {
  card?.scrollIntoView?.({ block: 'nearest' })
}

type CardProps = { title: string; code?: string; hint?: string; children: ReactNode }

function RequestCard({ title, code, hint, children }: CardProps) {
  return (
    <section ref={reveal} className={styles.card} aria-label={title} aria-live="polite">
      <strong className={styles.title}>{title}</strong>
      {code ? <output className={styles.code}>{spacedCode(code)}</output> : null}
      {hint ? <p className={styles.hint}>{hint}</p> : null}
      <div className={styles.actions}>{children}</div>
    </section>
  )
}

function Incoming({ request }: { request: IncomingLink }) {
  const t = useT()
  const isBusy = useComputersStore((state) => state.isBusy)
  const answer = useComputersStore((state) => state.answer)
  const { name, code, accepted } = request
  return (
    <RequestCard
      title={t('computers.incomingTitle', { name })}
      code={code}
      hint={t(accepted ? 'computers.incomingWaiting' : 'computers.incomingHint', { name })}
    >
      <Button type="button" disabled={isBusy} onClick={() => void answer(false)}>
        {t(accepted ? 'computers.cancel' : 'computers.refuse')}
      </Button>
      {accepted ? null : (
        <Button type="button" variant="primary" disabled={isBusy} onClick={() => void answer(true)}>
          {t('computers.accept')}
        </Button>
      )}
    </RequestCard>
  )
}

function Outgoing({ request }: { request: OutgoingLink }) {
  const t = useT()
  const isBusy = useComputersStore((state) => state.isBusy)
  const confirm = useComputersStore((state) => state.confirm)
  const cancel = useComputersStore((state) => state.cancel)
  const { name, code, progress, error } = request

  if (progress === 'comparing' || progress === 'waiting') {
    const isComparing = progress === 'comparing'
    return (
      <RequestCard
        title={t('computers.compareTitle', { name })}
        code={code}
        hint={isComparing ? t('computers.compareHint') : t('computers.waiting', { name })}
      >
        <Button type="button" disabled={isBusy} onClick={() => void cancel()}>
          {t('computers.cancel')}
        </Button>
        {isComparing ? (
          <Button type="button" variant="primary" disabled={isBusy} onClick={() => void confirm()}>
            {t('computers.same')}
          </Button>
        ) : null}
      </RequestCard>
    )
  }

  const outcome = {
    linked: t('computers.linked', { name }),
    refused: t('computers.refused', { name }),
    expired: t('computers.expired'),
    failed: t(errorKey(error ?? 'unreachable')),
  }[progress]
  return (
    <RequestCard title={outcome}>
      <Button type="button" onClick={() => void cancel()}>
        {t('computers.dismiss')}
      </Button>
    </RequestCard>
  )
}

/** The link requests under way, each with the number both computers show. */
export function LinkRequests() {
  const incoming = useComputersStore((state) => state.desk?.incoming)
  const outgoing = useComputersStore((state) => state.desk?.outgoing)
  return (
    <>
      {incoming ? <Incoming request={incoming} /> : null}
      {outgoing ? <Outgoing request={outgoing} /> : null}
    </>
  )
}
