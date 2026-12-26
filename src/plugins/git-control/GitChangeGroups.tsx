import { ChevronRight, FileText, Minus, Plus, RotateCcw } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import styles from './GitChangeGroups.module.css'
import { type ChangeGroupKind, type ChangeItem, kindLetter, splitPath } from './gitChanges'
import { absoluteRepoPath } from './gitControl.helpers'

const MAX_ROWS = 400

export type GitChangeActions = {
  stage: (paths: string[]) => void
  unstage: (paths: string[]) => void
  discard: (items: ChangeItem[]) => void | Promise<void>
}

function ActionButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}

function useOpeners(projectId: string, repoRoot: string) {
  const createDiffPane = useProjectsStore((s) => s.createDiffPane)
  const createFilePane = useProjectsStore((s) => s.createFilePane)
  const openPane = useProjectsStore((s) => s.openPane)
  const requestPaneFocus = useUiStore((s) => s.requestPaneFocus)
  const show = (paneId: string) => {
    openPane(projectId, paneId)
    requestPaneFocus(paneId)
  }
  const openFile = (item: ChangeItem) =>
    show(createFilePane(projectId, { filePath: absoluteRepoPath(repoRoot, item.path) }).id)
  return {
    openFile,
    openDiff: (item: ChangeItem, staged: boolean) =>
      item.untracked
        ? openFile(item)
        : show(createDiffPane(projectId, { filePath: item.path, repoRoot, staged }).id),
  }
}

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
  const openers = useOpeners(projectId, repoRoot)
  if (items.length === 0) return null
  const paths = items.map((item) => item.path)
  const shown = items.slice(0, MAX_ROWS)
  const staged = kind === 'staged'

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
          {kind === 'changes' ? (
            <ActionButton
              label={t('git.discardAll')}
              disabled={disabled}
              onClick={() => void actions.discard(items)}
            >
              <RotateCcw size={13} />
            </ActionButton>
          ) : null}
          {staged ? (
            <ActionButton
              label={t('git.unstageAll')}
              disabled={disabled}
              onClick={() => actions.unstage(paths)}
            >
              <Minus size={13} />
            </ActionButton>
          ) : (
            <ActionButton
              label={t('git.stageAll')}
              disabled={disabled}
              onClick={() => actions.stage(paths)}
            >
              <Plus size={13} />
            </ActionButton>
          )}
        </span>
        <span className={styles.count}>{items.length}</span>
      </div>
      {open ? (
        <div className={styles.rows}>
          {shown.map((item) => {
            const { dir, name } = splitPath(item.path)
            return (
              <div
                key={`${kind}:${item.path}`}
                className={`${styles.row} ${styles[item.kind]}`}
                role="button"
                tabIndex={0}
                title={item.originalPath ? `${item.originalPath} → ${item.path}` : item.path}
                onClick={() => openers.openDiff(item, staged)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') openers.openDiff(item, staged)
                }}
              >
                <span className={styles.name}>{name}</span>
                {dir ? <span className={styles.dir}>{dir}</span> : null}
                <span className={styles.rowActions}>
                  {item.kind !== 'deleted' ? (
                    <ActionButton
                      label={t('git.files.goTo')}
                      onClick={() => openers.openFile(item)}
                    >
                      <FileText size={13} />
                    </ActionButton>
                  ) : null}
                  {kind === 'changes' ? (
                    <ActionButton
                      label={t('git.discard')}
                      disabled={disabled}
                      onClick={() => void actions.discard([item])}
                    >
                      <RotateCcw size={13} />
                    </ActionButton>
                  ) : null}
                  {staged ? (
                    <ActionButton
                      label={t('git.unstage')}
                      disabled={disabled}
                      onClick={() => actions.unstage([item.path])}
                    >
                      <Minus size={13} />
                    </ActionButton>
                  ) : (
                    <ActionButton
                      label={t('git.stage')}
                      disabled={disabled}
                      onClick={() => actions.stage([item.path])}
                    >
                      <Plus size={13} />
                    </ActionButton>
                  )}
                </span>
                <span className={styles.letter} aria-hidden>
                  {kindLetter(item.kind)}
                </span>
              </div>
            )
          })}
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
