import { X } from 'lucide-react'
import type { CSSProperties } from 'react'

import { cx } from '../../components/ui/cx'
import { IconButton } from '../../components/ui/IconButton'
import { useT } from '../../lib/i18n'
import type { LinkedComputer, LinkedComputerStatus } from '../../lib/tauri'
import { computerState, STATE_HINT_KEYS, STATE_KEYS, systemName } from './computers.text'
import styles from './ComputersBoard.module.css'

type ScreenProps = {
  name: string
  platform: string
  state: string
  tone: 'here' | ReturnType<typeof computerState>
  hint?: string
  style?: CSSProperties
  onRemove?: () => void
  isBusy?: boolean
}

function Screen({ name, platform, state, tone, hint, style, onRemove, isBusy }: ScreenProps) {
  const t = useT()
  return (
    <li className={styles.computer} style={style}>
      <div className={cx(styles.screen, tone === 'here' && styles.here)}>
        <strong className={styles.name} title={name}>
          {name}
        </strong>
        <span className={styles.system}>{systemName(platform)}</span>
        <span className={styles.state} title={hint}>
          {tone === 'here' ? null : (
            <span className={cx(styles.dot, styles[tone])} aria-hidden="true" />
          )}
          {state}
        </span>
        {onRemove ? (
          <IconButton
            type="button"
            size="sm"
            className={styles.remove}
            aria-label={t('computers.remove', { name })}
            title={t('computers.remove', { name })}
            disabled={isBusy}
            onClick={onRemove}
          >
            <X size={13} />
          </IconButton>
        ) : null}
      </div>
      <span className={styles.stand} aria-hidden="true" />
    </li>
  )
}

type LinkedScreenProps = {
  computer: LinkedComputer
  status: LinkedComputerStatus | undefined
  style: CSSProperties
  isBusy: boolean
  onRemove: () => void
}

export function LinkedScreen({ computer, status, style, isBusy, onRemove }: LinkedScreenProps) {
  const t = useT()
  const state = computerState(status)
  const hint = STATE_HINT_KEYS[state]
  return (
    <Screen
      name={computer.name}
      platform={computer.platform}
      state={t(STATE_KEYS[state])}
      tone={state}
      hint={hint ? t(hint) : undefined}
      style={style}
      isBusy={isBusy}
      onRemove={onRemove}
    />
  )
}

type OwnScreenProps = { name: string; platform: string; style: CSSProperties }

export function OwnScreen({ name, platform, style }: OwnScreenProps) {
  const t = useT()
  return (
    <Screen
      name={name}
      platform={platform}
      state={t('computers.thisComputer')}
      tone="here"
      style={style}
    />
  )
}
