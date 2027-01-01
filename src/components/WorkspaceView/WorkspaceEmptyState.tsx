import type { ReactElement } from 'react'

import { Button } from '../ui/Button'
import { EmptyPreview } from '../ui/EmptyPreview'
import { GhostPanes } from './GhostPanes'
import styles from './WorkspaceEmptyState.module.css'

export type WorkspaceEmptyAction = {
  label: string
  onClick: () => void
  shortcut?: string
}

type Props = {
  title: string
  description: string
  /** The first one is the button; the others are quiet lines under it. */
  actions: [WorkspaceEmptyAction, ...WorkspaceEmptyAction[]]
}

function Shortcut({ value }: { value: string }): ReactElement {
  return (
    <span className={styles.shortcut} aria-hidden="true">
      {value.split('+').map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  )
}

/** A project or group with nothing open: faded terminals and the ways to open one. */
export function WorkspaceEmptyState({ title, description, actions }: Props): ReactElement {
  const [main, ...others] = actions
  return (
    <EmptyPreview art={<GhostPanes />} title={title} description={description}>
      <Button type="button" variant="primary" onClick={main.onClick}>
        {main.label}
      </Button>
      <div className={styles.actions}>
        {others.map((action) => (
          <button key={action.label} type="button" onClick={action.onClick}>
            <span>{action.label}</span>
            {action.shortcut ? <Shortcut value={action.shortcut} /> : null}
          </button>
        ))}
      </div>
    </EmptyPreview>
  )
}
