import { type ReactElement, useState } from 'react'

import { readableError } from '../../../lib/errors'
import { useT } from '../../../lib/i18n'
import { CURRENT_VERSION } from '../../../lib/platform/changelogData'
import { isWindows } from '../../../lib/platform/platform'
import { buildReportUrl, ISSUES_URL, type ReportKind } from '../../../lib/platform/report/reportUrl'
import { openInBrowser } from '../../../lib/tauri'
import { AGENT_TYPE_LABELS } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Input'
import { Modal } from '../../ui/Modal'
import styles from './ReportModal.module.css'
const REPORT_WIDTH = 640
export function ReportModal(): ReactElement {
  const t = useT()
  const close = useUiStore((s) => s.closeModal)
  const [kind, setKind] = useState<ReportKind>('bug')
  const [text, setText] = useState('')
  const [steps, setSteps] = useState('')
  const [error, setError] = useState('')
  const agent = useChatStore((s) => s.draftAgent)
  // The two choices of the repository's form.
  const os = isWindows() ? 'Windows' : 'Linux'
  const launch = async (url: string): Promise<void> => {
    try {
      await openInBrowser(url)
    } catch (cause) {
      setError(readableError(cause))
    }
  }
  return (
    <Modal open onClose={close} title={t('report.title')} width={REPORT_WIDTH}>
      <div className={styles.form}>
        <div className={styles.switch}>
          {(['bug', 'idea'] as const).map((value) => (
            <Button
              key={value}
              aria-pressed={kind === value}
              variant={kind === value ? 'primary' : 'secondary'}
              onClick={() => setKind(value)}
            >
              {t(`report.${value}`)}
            </Button>
          ))}
        </div>
        <label htmlFor="report-text">{t(kind === 'bug' ? 'report.what' : 'report.problem')}</label>
        <Textarea
          id="report-text"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {kind === 'bug' && (
          <>
            <label htmlFor="report-steps">{t('report.steps')}</label>
            <Textarea
              id="report-steps"
              rows={2}
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
            />
          </>
        )}
        <p className={styles.metadata}>
          {t('report.included')}{' '}
          {kind === 'bug' && (
            <>
              Alethe {CURRENT_VERSION} · {os} · {AGENT_TYPE_LABELS[agent]} ·{' '}
            </>
          )}
          {t('report.privacy')}
        </p>
        <div className={styles.actions}>
          <Button
            variant="primary"
            disabled={!text.trim()}
            onClick={() =>
              void launch(
                buildReportUrl({
                  kind,
                  text,
                  steps,
                  version: CURRENT_VERSION,
                  os,
                  agent: AGENT_TYPE_LABELS[agent],
                  unknownSteps: t('report.unknownSteps'),
                }),
              )
            }
          >
            {t('report.continue')}
          </Button>
          <Button variant="link" onClick={() => void launch(ISSUES_URL)}>
            {t('report.existing')}
          </Button>
        </div>
        <p>{t('report.hint')}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
