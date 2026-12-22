import { Monitor } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'

import { type MessageKey, useT } from '../../../lib/i18n'
import {
  connectLinkedComputer,
  type LinkedComputer,
  linkedComputers,
  linkedComputersStatus,
  type LinkedComputerStatus,
  type LinkError,
  type LinkErrorKind,
  listenerCleanup,
  listenLinkedComputersChanged,
  removeLinkedComputer,
} from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import { Button } from '../../ui/Button'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { Input } from '../../ui/Input'
import styles from './LinkedComputersSection.module.css'
import { SettingRow, Switch } from './orchestration/rowControls'
import { SettingsSection } from './primitives'

const LINK_EXAMPLE = 'http://192.168.0.10:9340/?pair=…'
const STATUS_REFRESH_MS = 30_000

const ERROR_KEYS: Partial<Record<LinkErrorKind, MessageKey>> = {
  invalidLink: 'remote.computersErrorInvalid',
  expiredLink: 'remote.computersErrorExpired',
  ownLink: 'remote.computersErrorOwn',
  limitReached: 'remote.computersErrorLimit',
  unsupported: 'remote.computersErrorUnsupported',
  unreachable: 'remote.computersErrorUnreachable',
  unanswered: 'remote.computersErrorUnreachable',
}

function isLinkError(value: unknown): value is LinkError {
  return typeof value === 'object' && value !== null && 'kind' in value && 'message' in value
}

function statusKey(status: LinkedComputerStatus | undefined): MessageKey {
  if (!status) return 'remote.computersChecking'
  if (status.problem) return 'remote.computersRefused'
  if (!status.online) return 'remote.computersOffline'
  return status.allowsControl ? 'remote.computersReady' : 'remote.computersNotAllowed'
}

/** The linked computers and whether each answers, kept fresh while the page is open. */
function useLinkedComputers() {
  const [computers, setComputers] = useState<LinkedComputer[]>([])
  const [statuses, setStatuses] = useState<Record<string, LinkedComputerStatus>>({})

  const refresh = useCallback(async () => {
    try {
      const linked = await linkedComputers()
      setComputers(linked)
      if (linked.length === 0) return
      const answered = await linkedComputersStatus()
      setStatuses(Object.fromEntries(answered.map((status) => [status.id, status])))
    } catch {
      // The next refresh asks again; until then the last known state stays.
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), STATUS_REFRESH_MS)
    const stopListening = listenerCleanup(
      listenLinkedComputersChanged(() => void refresh()),
      () => undefined,
    )
    return () => {
      window.clearInterval(timer)
      stopListening()
    }
  }, [refresh])

  return { computers, statuses, refresh }
}

/** Other computers whose agents and this one's can work on each other's projects and terminals. */
export function LinkedComputersSection() {
  const t = useT()
  const isAllowed = useProjectsStore((state) => state.preferences.remoteAllowComputerControl)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const { computers, statuses, refresh } = useLinkedComputers()
  const [link, setLink] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setIsBusy(true)
    setError(null)
    try {
      await change()
      await refresh()
      return true
    } catch (failure) {
      const key = isLinkError(failure) ? ERROR_KEYS[failure.kind] : undefined
      setError(key ? t(key) : isLinkError(failure) ? failure.message : String(failure))
      return false
    } finally {
      setIsBusy(false)
    }
  }

  const connect = async (event: FormEvent) => {
    event.preventDefault()
    if (await run(() => connectLinkedComputer(link))) setLink('')
  }

  return (
    <SettingsSection
      id="remote-computers"
      title={t('remote.computersTitle')}
      description={t('remote.computersDesc')}
    >
      <SettingRow label={t('remote.computersAllow')} hint={t('remote.computersAllowHint')}>
        <Switch
          checked={isAllowed}
          label={t('remote.computersAllow')}
          onChange={(next) => setPreferences({ remoteAllowComputerControl: next })}
        />
      </SettingRow>

      {computers.length > 0 ? (
        <ul className={styles.list}>
          {computers.map((computer) => (
            <li className={styles.computer} key={computer.id}>
              <Monitor className={styles.icon} size={16} aria-hidden="true" />
              <div className={styles.copy}>
                <strong>{computer.name}</strong>
                <span>{t(statusKey(statuses[computer.id]))}</span>
              </div>
              <Button
                variant="danger-quiet"
                size="sm"
                type="button"
                disabled={isBusy}
                onClick={() => void run(() => removeLinkedComputer(computer.id))}
              >
                {t('remote.computersRemove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <Field as="div">
        <FieldLabel htmlFor="remote-computers-link">{t('remote.computersLink')}</FieldLabel>
        <form className={styles.form} onSubmit={(event) => void connect(event)}>
          <Input
            id="remote-computers-link"
            className={styles.link}
            value={link}
            placeholder={LINK_EXAMPLE}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setLink(event.target.value)}
          />
          <Button variant="primary" type="submit" disabled={isBusy || link.trim() === ''}>
            {t('remote.computersConnect')}
          </Button>
        </form>
        <FieldHint as="p">{t('remote.computersHelp')}</FieldHint>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </Field>
    </SettingsSection>
  )
}
