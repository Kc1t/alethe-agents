import { type MutableRefObject, useEffect, useRef, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { notifyPlaybooksChanged } from '../../../../lib/playbooks/changes'
import { attachDocs } from '../../../../lib/playbooks/flowView'
import { parseProviderCatalog } from '../../../../lib/playbooks/providerCatalog'
import { createPlaybooksState, type PlaybooksState } from '../../../../lib/playbooks/state'
import {
  orchestratorPlaybooks,
  orchestratorProviderCatalog,
  orchestratorResetPlaybooks,
  type SkillPlaybooks,
} from '../../../../lib/tauri'
import type { PlaybooksGuard } from './context'
import styles from './Playbooks.module.css'
import { PlaybooksEditor } from './PlaybooksEditor'

type Loaded = { file: SkillPlaybooks; state: PlaybooksState; generation: number }
type Failure = { message: string; text: string | null }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Undefined keeps the bundled catalog: an unusable installed copy must not block the editor.
const installedProviders = () =>
  orchestratorProviderCatalog()
    .then((file) => (file ? (parseProviderCatalog(file.text) ?? undefined) : undefined))
    .catch(() => undefined)

function workflowFor(state: PlaybooksState, playbook: string | null): string | undefined {
  if (!playbook) return undefined
  return Object.values(state.workflows).find(
    (workflow) => workflow.kind === 'playbook' && workflow.key === playbook,
  )?.id
}

export function PlaybooksPage({
  guard,
  initialPlaybook = null,
  onOpenOrchestration,
}: {
  guard?: MutableRefObject<PlaybooksGuard | null>
  initialPlaybook?: string | null
  onOpenOrchestration?: () => void
} = {}) {
  const t = useT()
  // Only the first load opens on it; a reload after saving keeps what the person picked since
  const focus = useRef(initialPlaybook)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<Failure | null>(null)
  const [generation, setGeneration] = useState(0)
  const [resetting, setResetting] = useState<'confirm' | 'busy' | null>(null)
  const [copied, setCopied] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([orchestratorPlaybooks(), installedProviders()])
      .then(([file, providers]) => {
        if (!live) return
        try {
          const state = createPlaybooksState(file.text, new Date(), providers)
          attachDocs(state)
          state.wf = workflowFor(state, focus.current) ?? state.wf
          focus.current = null
          setLoaded({ file, state, generation })
          setError(null)
        } catch (failure) {
          setError({ message: errorText(failure), text: file.text })
        }
      })
      .catch((failure: unknown) => {
        if (live) setError({ message: errorText(failure), text: null })
      })
    return () => {
      live = false
    }
  }, [generation])

  const reload = () => setGeneration((value) => value + 1)

  const reset = async () => {
    setResetting('busy')
    setResetError(null)
    try {
      await orchestratorResetPlaybooks()
      notifyPlaybooksChanged()
      setResetting(null)
      reload()
    } catch (failure) {
      setResetting(null)
      setResetError(errorText(failure))
    }
  }

  if (error)
    return (
      <div className={styles.status} role="alert">
        <p>{t('playbooks.loadFailed', { error: error.message })}</p>
        {resetError ? <p>{t('playbooks.resetFailed', { error: resetError })}</p> : null}
        {resetting ? (
          <>
            <p>{t('playbooks.resetConfirm')}</p>
            <div className={styles.saveRow}>
              {error.text !== null ? (
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(error.text ?? '')
                      .then(() => setCopied(true))
                  }}
                >
                  {copied ? t('playbooks.copied') : t('playbooks.copyCurrent')}
                </button>
              ) : null}
              <button
                type="button"
                className={`${styles.button} ${styles.primary}`}
                disabled={resetting === 'busy'}
                onClick={() => void reset()}
              >
                {t('playbooks.resetConfirmButton')}
              </button>
              <button
                type="button"
                className={styles.button}
                disabled={resetting === 'busy'}
                onClick={() => setResetting(null)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </>
        ) : (
          <div className={styles.saveRow}>
            <button type="button" className={styles.button} onClick={reload}>
              {t('playbooks.retry')}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                setCopied(false)
                setResetting('confirm')
              }}
            >
              {t('playbooks.resetBundled')}
            </button>
          </div>
        )}
      </div>
    )
  if (!loaded) return <div className={styles.status}>{t('playbooks.loading')}</div>
  return (
    <PlaybooksEditor
      key={loaded.generation}
      file={loaded.file}
      initial={loaded.state}
      onSaved={(file) => setLoaded((current) => (current ? { ...current, file } : current))}
      onDiscard={reload}
      guard={guard}
      onOpenOrchestration={onOpenOrchestration}
    />
  )
}
