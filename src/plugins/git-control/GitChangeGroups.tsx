import { ChevronRight, List, ListTree } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useT } from '../../lib/i18n'
import { GitActionButton } from './GitActionButton'
import styles from './GitChangeGroups.module.css'
import { type ChangeGroupKind, type ChangeItem, changeTree } from './gitChanges'
import { GitChangeTree } from './GitChangeTree'
import { GitFileRow } from './GitFileRow'
import { useGitFilesView } from './gitFilesView'
import { type GitChangeActions, GitItemActions } from './GitItemActions'
import { useChangeOpeners } from './useChangeOpeners'

export type { GitChangeActions } from './GitItemActions'

const MAX_ROWS = 400

type GroupProps = {
  kind: ChangeGroupKind
  items: ChangeItem[]
  projectId: string
  repoRoot: string
  disabled: boolean
  actions: GitChangeActions
}

function ChangeGroup({ kind, items, projectId, repoRoot, disabled, actions }: GroupProps) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const view = useGitFilesView((state) => state.view)
  const toggleView = useGitFilesView((state) => state.toggle)
  const openers = useChangeOpeners(projectId, repoRoot)
  const shown = useMemo(() => items.slice(0, MAX_ROWS), [items])
  const tree = useMemo(() => (view === 'tree' ? changeTree(shown) : []), [view, shown])
  if (items.length === 0) return null

  return (
    <section className={styles.group}>
      <div
        className={styles.groupHead}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') setOpen((value) => !value)
        }}
      >
        <ChevronRight size={13} className={open ? styles.chevOpen : styles.chev} />
        <span className={styles.groupLabel}>{t(`git.group.${kind}`)}</span>
        <span className={styles.groupActions}>
          <GitActionButton
            label={view === 'tree' ? t('git.files.viewList') : t('git.files.viewTree')}
            onClick={toggleView}
          >
            {view === 'tree' ? <List size={13} /> : <ListTree size={13} />}
          </GitActionButton>
          <GitItemActions
            kind={kind}
            items={items}
            scope="all"
            disabled={disabled}
            actions={actions}
          />
        </span>
        <span className={styles.count}>{items.length}</span>
      </div>
      {open ? (
        <div className={styles.rows}>
          {view === 'tree' ? (
            <GitChangeTree
              kind={kind}
              nodes={tree}
              disabled={disabled}
              actions={actions}
              openers={openers}
            />
          ) : (
            shown.map((item) => (
              <GitFileRow
                key={`${kind}:${item.path}`}
                kind={kind}
                item={item}
                depth={0}
                showFolder
                disabled={disabled}
                actions={actions}
                openers={openers}
              />
            ))
          )}
          {items.length > shown.length ? (
            <p className={styles.more}>
              {t('git.files.more', { count: items.length - shown.length })}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

export function GitChangeGroups({
  groups,
  ...rest
}: Omit<GroupProps, 'kind' | 'items'> & { groups: Record<ChangeGroupKind, ChangeItem[]> }) {
  return (
    <div className={styles.groups}>
      <ChangeGroup kind="conflicts" items={groups.conflicts} {...rest} />
      <ChangeGroup kind="staged" items={groups.staged} {...rest} />
      <ChangeGroup kind="changes" items={groups.changes} {...rest} />
    </div>
  )
}
