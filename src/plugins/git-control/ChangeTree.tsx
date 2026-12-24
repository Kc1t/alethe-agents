import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderSearch,
  LayoutGrid,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import { type GitFileChange, openInFileExplorer } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import {
  absoluteRepoPath,
  buildTree,
  collectPaths,
  type GroupKind,
  type TreeNode,
  uniquePaths,
} from './gitControl.helpers'
import styles from './GitControl.module.css'

export function ChangeGroup({
  projectId,
  repoRoot,
  kind,
  label,
  items,
  disabled,
  onPrimary,
  onDiscard,
}: {
  projectId: string
  repoRoot: string
  kind: GroupKind
  label: string
  items: GitFileChange[]
  disabled: boolean
  onPrimary: (paths: string[]) => void
  onDiscard?: (paths: string[]) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const tree = useMemo(() => buildTree(items), [items])
  if (items.length === 0) return null
  const paths = uniquePaths(items)
  const primaryTitle = kind === 'staged' ? t('git.unstageAll') : t('git.stageAll')
  const confirmDiscard = async (selected: string[]) => {
    if (!onDiscard) return
    if (await confirmAction(t('git.confirm.discard', { count: selected.length })))
      onDiscard(selected)
  }
  return (
    <section className={styles.group}>
      <div className={styles.groupHeader}>
        <button
          type="button"
          className={styles.groupToggle}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <strong>{label}</strong>
          <span>{items.length}</span>
        </button>
        <div className={styles.groupActions}>
          {onDiscard ? (
            <button
              type="button"
              disabled={disabled}
              title={t('git.discardAll')}
              aria-label={t('git.discardAll')}
              onClick={() => confirmDiscard(paths)}
            >
              <RotateCcw size={13} />
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled}
            title={primaryTitle}
            aria-label={primaryTitle}
            onClick={() => onPrimary(paths)}
          >
            {kind === 'staged' ? <Minus size={14} /> : <Plus size={14} />}
          </button>
        </div>
      </div>
      {open ? (
        <div className={styles.tree}>
          {tree.map((node) => (
            <TreeNodeView
              key={node.type === 'dir' ? `d:${node.path}` : `f:${node.change.path}`}
              projectId={projectId}
              repoRoot={repoRoot}
              node={node}
              kind={kind}
              depth={0}
              disabled={disabled}
              onPrimary={onPrimary}
              onDiscard={onDiscard ? (paths) => void confirmDiscard(paths) : undefined}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

function TreeNodeView({
  projectId,
  repoRoot,
  node,
  kind,
  depth,
  disabled,
  onPrimary,
  onDiscard,
}: {
  projectId: string
  repoRoot: string
  node: TreeNode
  kind: GroupKind
  depth: number
  disabled: boolean
  onPrimary: (paths: string[]) => void
  onDiscard?: (paths: string[]) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const indent = { paddingLeft: 8 + depth * 12 }

  const createDiffPane = useProjectsStore((s) => s.createDiffPane)
  const createFilePane = useProjectsStore((s) => s.createFilePane)
  const openPane = useProjectsStore((s) => s.openPane)
  const requestPaneFocus = useUiStore((s) => s.requestPaneFocus)

  const handleDoubleClick = (filePath: string) => {
    if (kind === 'untracked') {
      openFile(filePath)
      return
    }
    const isStaged = kind === 'staged'
    const pane = createDiffPane(projectId, { filePath, repoRoot, staged: isStaged })
    openPane(projectId, pane.id)
    requestPaneFocus(pane.id)
  }

  const openFile = (filePath: string) => {
    const pane = createFilePane(projectId, { filePath: absoluteRepoPath(repoRoot, filePath) })
    openPane(projectId, pane.id)
    requestPaneFocus(pane.id)
  }

  if (node.type === 'file') {
    const change = node.change
    const isStaged = kind === 'staged'
    return (
      <div
        className={styles.file}
        style={indent}
        title={change.originalPath ? `${change.originalPath} → ${change.path}` : change.path}
        onDoubleClick={() => handleDoubleClick(change.path)}
      >
        <span className={styles.fileName}>{node.name}</span>
        <span className={`${styles.status} ${statusClass(kind, change.status)}`}>
          {statusChar(kind, change.status)}
        </span>
        <div className={styles.fileActions}>
          <button
            type="button"
            title={t('files.reveal')}
            aria-label={t('files.reveal')}
            onClick={() => void openInFileExplorer(absoluteRepoPath(repoRoot, change.path))}
          >
            <FolderSearch size={12} />
          </button>
          <button
            type="button"
            title={t('files.addToGrid')}
            aria-label={t('files.addToGrid')}
            onClick={() => openFile(change.path)}
          >
            <LayoutGrid size={12} />
          </button>
          {onDiscard ? (
            <button
              type="button"
              disabled={disabled}
              title={t('git.discard')}
              aria-label={t('git.discard')}
              onClick={() => onDiscard([change.path])}
            >
              <RotateCcw size={12} />
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled}
            title={isStaged ? t('git.unstage') : t('git.stage')}
            aria-label={isStaged ? t('git.unstage') : t('git.stage')}
            onClick={() => onPrimary([change.path])}
          >
            {isStaged ? <Minus size={13} /> : <Plus size={13} />}
          </button>
        </div>
      </div>
    )
  }

  const descendants = collectPaths(node)
  const isStaged = kind === 'staged'
  return (
    <>
      <div className={styles.dir} style={indent}>
        <button
          type="button"
          className={styles.dirToggle}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <Folder size={13} className={styles.dirIcon} />
          <span className={styles.dirName}>{node.name}</span>
        </button>
        <div className={styles.fileActions}>
          {onDiscard ? (
            <button
              type="button"
              disabled={disabled}
              title={t('git.discardAll')}
              aria-label={t('git.discardAll')}
              onClick={() => onDiscard(descendants)}
            >
              <RotateCcw size={12} />
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled}
            title={isStaged ? t('git.unstageAll') : t('git.stageAll')}
            aria-label={isStaged ? t('git.unstageAll') : t('git.stageAll')}
            onClick={() => onPrimary(descendants)}
          >
            {isStaged ? <Minus size={13} /> : <Plus size={13} />}
          </button>
        </div>
      </div>
      {open
        ? node.children.map((child) => (
            <TreeNodeView
              key={child.type === 'dir' ? `d:${child.path}` : `f:${child.change.path}`}
              projectId={projectId}
              repoRoot={repoRoot}
              node={child}
              kind={kind}
              depth={depth + 1}
              disabled={disabled}
              onPrimary={onPrimary}
              onDiscard={onDiscard}
            />
          ))
        : null}
    </>
  )
}

function statusClass(kind: GroupKind, status: string): string {
  if (kind === 'untracked') return styles.stAdded
  if (kind === 'conflicts') return styles.stConflict
  const code = (status.trim()[0] ?? '').toUpperCase()
  if (code === 'A') return styles.stAdded
  if (code === 'D') return styles.stDeleted
  if (code === 'R' || code === 'C') return styles.stRenamed
  if (code === 'M') return styles.stModified
  return styles.stOther
}

function statusChar(kind: GroupKind, status: string): string {
  if (kind === 'untracked') return 'U'
  if (kind === 'conflicts') return '!'
  return (status.trim()[0] ?? '•').toUpperCase()
}
