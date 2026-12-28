import { FileText } from 'lucide-react'
import type { CSSProperties } from 'react'

import { useT } from '../../lib/i18n'
import { GitActionButton } from './GitActionButton'
import { type ChangeGroupKind, type ChangeItem, kindLetter, splitPath } from './gitChanges'
import styles from './GitFileRow.module.css'
import { type GitChangeActions, GitItemActions } from './GitItemActions'
import type { ChangeOpeners } from './useChangeOpeners'

type Props = {
  kind: ChangeGroupKind
  item: ChangeItem
  depth: number
  showFolder: boolean
  disabled: boolean
  actions: GitChangeActions
  openers: ChangeOpeners
}

export const ROW_INDENT_PX = 12
export const ROW_BASE_PX = 24

export function GitFileRow({ kind, item, depth, showFolder, disabled, actions, openers }: Props) {
  const t = useT()
  const { dir, name } = splitPath(item.path)
  const staged = kind === 'staged'
  return (
    <div
      className={`${styles.row} ${styles[item.kind]}`}
      style={{ '--row-indent': `${ROW_BASE_PX + depth * ROW_INDENT_PX}px` } as CSSProperties}
      role="button"
      tabIndex={0}
      title={item.originalPath ? `${item.originalPath} → ${item.path}` : item.path}
      onClick={() => openers.openDiff(item, staged)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') openers.openDiff(item, staged)
      }}
    >
      <span className={styles.name}>{name}</span>
      {showFolder && dir ? <span className={styles.dir}>{dir}</span> : null}
      <span className={styles.spacer} />
      <span className={styles.actions}>
        {item.kind !== 'deleted' ? (
          <GitActionButton label={t('git.files.goTo')} onClick={() => openers.openFile(item)}>
            <FileText size={13} />
          </GitActionButton>
        ) : null}
        <GitItemActions
          kind={kind}
          items={[item]}
          scope="one"
          disabled={disabled}
          actions={actions}
        />
      </span>
      <span className={styles.letter} aria-hidden>
        {kindLetter(item.kind)}
      </span>
    </div>
  )
}
