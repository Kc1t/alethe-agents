import { ShieldAlert } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { CapabilityList } from '../preferences/pluginCapabilities'
import styles from './PluginTrustModal.module.css'

export type TrustQuestion = {
  /** `install` asks before the download, `enable` about a plugin that is already here. */
  step: 'install' | 'enable'
  id: string
  name: string
  author: string
  capabilities: readonly string[]
}

type Props = {
  question: TrustQuestion | null
  /** Set when it opens from inside another window. */
  nested?: boolean
  onConfirm: (question: TrustQuestion) => void
  onClose: () => void
}

/** The one question before a plugin runs: who made it and what it asks for. */
export function PluginTrustModal({ question, nested = false, onConfirm, onClose }: Props) {
  const t = useT()
  const installing = question?.step === 'install'
  const name = question?.name ?? ''
  return (
    <Modal
      open={question !== null}
      onClose={onClose}
      nested={nested}
      width={480}
      title={t(installing ? 'market.installTitle' : 'prefs.pluginsTrustTitle', { name })}
      footer={
        <>
          <Button type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            type="button"
            onClick={() => {
              onClose()
              if (question) onConfirm(question)
            }}
          >
            {t(installing ? 'market.install' : 'prefs.pluginsTrustConfirm')}
          </Button>
        </>
      }
    >
      {question?.author ? (
        <p className={styles.author}>{t('prefs.pluginsCatalogBy', { author: question.author })}</p>
      ) : null}
      <p className={styles.label}>{t('prefs.pluginsTrustCapabilities')}</p>
      <CapabilityList capabilities={question?.capabilities ?? []} />
      <p className={styles.caution}>
        <ShieldAlert size={14} />
        {t('prefs.pluginsTrustBody')}
      </p>
    </Modal>
  )
}
