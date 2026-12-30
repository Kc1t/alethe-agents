import { Minus, Plus, RotateCcw } from 'lucide-react'

import { type MessageKey, useT } from '../../lib/i18n'
import { GitActionButton } from './GitActionButton'
import type { ChangeGroupKind, ChangeItem } from './gitChanges'

export type GitChangeActions = {
  stage: (paths: string[]) => void
  unstage: (paths: string[]) => void
  discard: (items: ChangeItem[]) => void | Promise<void>
}

type Props = {
  kind: ChangeGroupKind
  items: ChangeItem[]
  scope: 'one' | 'all' | { folder: string }
  disabled: boolean
  actions: GitChangeActions
}

export function GitItemActions({ kind, items, scope, disabled, actions }: Props) {
  const t = useT()
  const paths = items.map((item) => item.path)
  const folder = typeof scope === 'object' ? scope.folder : null
  const label = (one: MessageKey, all: MessageKey, inFolder: MessageKey) =>
    folder ? t(inFolder, { folder }) : scope === 'all' ? t(all) : t(one)
  return (
    <>
      {kind === 'changes' ? (
        <GitActionButton
          label={label('git.discard', 'git.discardAll', 'git.discardFolder')}
          disabled={disabled}
          onClick={() => void actions.discard(items)}
        >
          <RotateCcw size={13} />
        </GitActionButton>
      ) : null}
      {kind === 'staged' ? (
        <GitActionButton
          label={label('git.unstage', 'git.unstageAll', 'git.unstageFolder')}
          disabled={disabled}
          onClick={() => actions.unstage(paths)}
        >
          <Minus size={13} />
        </GitActionButton>
      ) : (
        <GitActionButton
          label={label('git.stage', 'git.stageAll', 'git.stageFolder')}
          disabled={disabled}
          onClick={() => actions.stage(paths)}
        >
          <Plus size={13} />
        </GitActionButton>
      )}
    </>
  )
}
