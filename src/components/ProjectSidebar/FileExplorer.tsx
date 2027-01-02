import { convertFileSrc } from '@tauri-apps/api/core'
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  FolderOpen,
  FolderSearch,
  LayoutGrid,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useGitStatusPolling } from '../../hooks/useGitStatusPolling'
import { readableError } from '../../lib/errors'
import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import { writeFileDragPayload } from '../../lib/platform/fileDrag'
import { basename } from '../../lib/platform/paths'
import {
  deleteFilesystemEntry,
  type DirectoryEntry,
  getPtyCwd,
  gitStatus,
  listDirectory,
  openInFileExplorer,
  readTextFile,
  renameFilesystemEntry,
} from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { EmptyPreview, GhostLine } from '../ui/EmptyPreview'
import { Modal } from '../ui/Modal'
import { ContextMenu, type MenuItem } from './ContextMenu'
import styles from './FileExplorer.module.css'
import { buildGitExplorerIndex, getGitEntryStatus, type GitExplorerIndex } from './fileExplorerGit'
import { FileIcon } from './FileIcon'

const GHOST_TREE = [
  { depth: 0, folder: true, width: '46%' },
  { depth: 1, folder: true, width: '38%' },
  { depth: 2, folder: false, width: '52%' },
  { depth: 2, folder: false, width: '40%' },
  { depth: 0, folder: false, width: '34%' },
] as const

function GhostFileTree(): ReactElement {
  return (
    <div className={styles.ghostTree}>
      {GHOST_TREE.map((row) => (
        <div
          key={`${row.depth}-${row.width}`}
          className={styles.ghostTreeRow}
          style={{ paddingLeft: row.depth * 14 }}
        >
          {row.folder ? <Folder size={13} /> : <span className={styles.ghostTreeFile} />}
          <GhostLine width={row.width} />
        </div>
      ))}
    </div>
  )
}

type FileExplorerProps = {
  projectId: string
  cwd: string
  ptyId: string | null
  terminalName: string
}

type Preview = DirectoryEntry & { content: string | null; error: string | null }
type FileContextMenuState = { entry: DirectoryEntry; x: number; y: number }

const IMAGE_PATTERN = /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i
const VIDEO_PATTERN = /\.(mp4|m4v|mov|webm|ogv)$/i
const PDF_PATTERN = /\.pdf$/i
const MARKDOWN_PATTERN = /\.(md|markdown|mdx)$/i
const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024

export function FileExplorer({ projectId, cwd, ptyId, terminalName }: FileExplorerProps) {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const createFilePane = useProjectsStore((state) => state.createFilePane)
  const openPane = useProjectsStore((state) => state.openPane)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const requestPaneFocus = useUiStore((state) => state.requestPaneFocus)
  const openMarkdownSidebar = useUiStore((state) => state.openMarkdownSidebar)
  const [reloadKey, setReloadKey] = useState(0)
  const [liveCwd, setLiveCwd] = useState(cwd)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [menu, setMenu] = useState<FileContextMenuState | null>(null)
  const [gitIndex, setGitIndex] = useState<GitExplorerIndex | null>(null)
  const lastGitRefreshRef = useRef(0)

  const refreshGit = useCallback(
    async (quiet = false) => {
      if (quiet) {
        const now = Date.now()
        if (now - lastGitRefreshRef.current < 1500) return
        lastGitRefreshRef.current = now
      }
      if (!liveCwd) {
        setGitIndex(null)
        return
      }
      try {
        const status = await gitStatus(liveCwd)
        setGitIndex(buildGitExplorerIndex(status))
      } catch {
        setGitIndex(null)
      }
    },
    [liveCwd],
  )

  useEffect(() => {
    void refreshGit(false)
  }, [refreshGit, reloadKey])

  useGitStatusPolling(refreshGit, lastGitRefreshRef)

  useEffect(() => {
    setLiveCwd(cwd)
    if (cwd || !ptyId) return
    let cancelled = false
    getPtyCwd(ptyId)
      .then((value) => {
        if (!cancelled && value) setLiveCwd(value)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [cwd, ptyId])

  const addToGrid = (entry: DirectoryEntry) => {
    if (entry.is_dir) return
    const pane = createFilePane(projectId, { filePath: entry.path })
    openPane(projectId, pane.id)
    requestPaneFocus(pane.id)
    setMenu(null)
  }

  const openMarkdownInSidebar = (entry: DirectoryEntry) => {
    if (entry.is_dir || !MARKDOWN_PATTERN.test(entry.path)) return
    openMarkdownSidebar(entry.path, entry.name)
    setPreferences({ rightSidebarVisible: true })
    setPreview(null)
    setMenu(null)
  }

  const showPreview = async (entry: DirectoryEntry) => {
    if (entry.is_dir) return
    setMenu(null)
    if (
      IMAGE_PATTERN.test(entry.path) ||
      VIDEO_PATTERN.test(entry.path) ||
      PDF_PATTERN.test(entry.path)
    ) {
      setPreview({ ...entry, content: null, error: null })
      return
    }
    if ((entry.size ?? 0) > MAX_TEXT_PREVIEW_BYTES) {
      setPreview({ ...entry, content: null, error: t('files.previewTooLarge') })
      return
    }
    setPreview({ ...entry, content: null, error: null })
    try {
      const content = await readTextFile(entry.path)
      setPreview((current) => (current?.path === entry.path ? { ...current, content } : current))
    } catch (error) {
      setPreview((current) =>
        current?.path === entry.path ? { ...current, error: readableError(error) } : current,
      )
    }
  }

  const renameEntry = async (entry: DirectoryEntry) => {
    setMenu(null)
    const nextName = window
      .prompt(t('files.renamePrompt', { name: entry.name }), entry.name)
      ?.trim()
    if (!nextName || nextName === entry.name) return
    try {
      await renameFilesystemEntry(entry.path, nextName)
      setReloadKey((value) => value + 1)
      pushToast({ title: t('files.renameDone'), body: nextName })
    } catch (error) {
      pushToast({ title: t('files.actionFailed'), body: readableError(error) })
    }
  }

  const deleteEntry = async (entry: DirectoryEntry) => {
    setMenu(null)
    if (
      !(await confirmAction(
        t(entry.is_dir ? 'files.deleteFolderConfirm' : 'files.deleteFileConfirm', {
          name: entry.name,
        }),
      ))
    )
      return
    try {
      await deleteFilesystemEntry(entry.path)
      setReloadKey((value) => value + 1)
      pushToast({ title: t('files.deleteDone'), body: entry.name })
    } catch (error) {
      pushToast({ title: t('files.actionFailed'), body: readableError(error) })
    }
  }

  const menuItems: MenuItem[] = menu
    ? [
        ...(!menu.entry.is_dir
          ? ([
              {
                kind: 'item',
                icon: <LayoutGrid size={13} />,
                label: t('files.addToGrid'),
                onClick: () => addToGrid(menu.entry),
              },
              {
                kind: 'item',
                icon: <Eye size={13} />,
                label: t('files.preview'),
                onClick: () => void showPreview(menu.entry),
              },
              ...(MARKDOWN_PATTERN.test(menu.entry.path)
                ? [
                    {
                      kind: 'item' as const,
                      icon: <PanelRightOpen size={13} />,
                      label: t('files.openMarkdownSidebar'),
                      onClick: () => openMarkdownInSidebar(menu.entry),
                    },
                  ]
                : []),
            ] satisfies MenuItem[])
          : []),
        {
          kind: 'item',
          icon: <FolderSearch size={13} />,
          label: t('files.reveal'),
          onClick: () => void openInFileExplorer(menu.entry.path),
        },
        {
          kind: 'item',
          icon: <Pencil size={13} />,
          label: t('files.rename'),
          onClick: () => void renameEntry(menu.entry),
        },
        {
          kind: 'item',
          danger: true,
          icon: <Trash2 size={13} />,
          label: t('files.delete'),
          onClick: () => void deleteEntry(menu.entry),
        },
      ]
    : []

  if (!liveCwd) {
    return <EmptyPreview size="compact" art={<GhostFileTree />} title={t('files.noActiveFolder')} />
  }

  return (
    <div className={styles.explorer} onContextMenu={(event) => event.preventDefault()}>
      <div className={styles.context} title={liveCwd}>
        <span className={styles.contextName}>{terminalName}</span>
        <span className={styles.contextPath}>{liveCwd}</span>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => void openInFileExplorer(liveCwd)}
          title={t('files.revealFolder')}
          aria-label={t('files.revealFolder')}
        >
          <FolderSearch size={13} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => setReloadKey((value) => value + 1)}
          title={t('files.refresh')}
          aria-label={t('files.refresh')}
        >
          <RefreshCw size={13} />
        </button>
      </div>
      <DirectoryNode
        projectId={projectId}
        path={liveCwd}
        name={rootName(liveCwd)}
        depth={0}
        initialOpen
        reloadKey={reloadKey}
        gitIndex={gitIndex}
        onOpen={addToGrid}
        onPreview={showPreview}
        onOpenMarkdownSidebar={openMarkdownInSidebar}
        onContextMenu={(event, entry) => {
          event.preventDefault()
          event.stopPropagation()
          setMenu({ entry, x: event.clientX, y: event.clientY })
        }}
      />

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}

      <FilePreviewModal
        preview={preview}
        onClose={() => setPreview(null)}
        onAdd={() => preview && addToGrid(preview)}
        onOpenMarkdownSidebar={() => preview && openMarkdownInSidebar(preview)}
      />
    </div>
  )
}

function DirectoryNode({
  projectId,
  path,
  name,
  depth,
  initialOpen = false,
  reloadKey,
  gitIndex,
  onOpen,
  onPreview,
  onOpenMarkdownSidebar,
  onContextMenu,
}: {
  projectId: string
  path: string
  name: string
  depth: number
  initialOpen?: boolean
  reloadKey: number
  gitIndex: GitExplorerIndex | null
  onOpen: (entry: DirectoryEntry) => void
  onPreview: (entry: DirectoryEntry) => void
  onOpenMarkdownSidebar: (entry: DirectoryEntry) => void
  onContextMenu: (event: React.MouseEvent, entry: DirectoryEntry) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(initialOpen)
  const [entries, setEntries] = useState<DirectoryEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)

  const dirGit = getGitEntryStatus(gitIndex, path, true)
  const dirKindClass = dirGit ? styles[`git_${dirGit.kind}`] : ''
  const dirDotClass = dirGit ? styles[`dot_${dirGit.kind}`] : ''
  const dirTitle = dirGit ? `${path} (${t(dirGit.labelKey)})` : path

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError(false)
    listDirectory(path)
      .then((result) => {
        if (!cancelled) setEntries(result)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, path, reloadKey])

  return (
    <div>
      <button
        type="button"
        className={`${styles.row} ${depth === 0 ? styles.rootRow : ''} ${dirKindClass}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => setOpen((value) => !value)}
        onContextMenu={
          depth === 0
            ? undefined
            : (event) => onContextMenu(event, { name, path, is_dir: true, size: null })
        }
        title={dirTitle}
      >
        {open ? (
          <ChevronDown size={13} className={styles.chevron} />
        ) : (
          <ChevronRight size={13} className={styles.chevron} />
        )}
        {open ? (
          <FolderOpen size={14} className={styles.dirIcon} />
        ) : (
          <Folder size={14} className={styles.dirIcon} />
        )}
        <span className={styles.name}>{name}</span>
        {dirGit && depth > 0 ? (
          <span
            className={`${styles.gitFolderDot} ${dirDotClass}`}
            title={t(dirGit.labelKey)}
            aria-label={t(dirGit.labelKey)}
          />
        ) : null}
      </button>
      {open ? (
        <div>
          {loading ? <div className={styles.message}>{t('files.loading')}</div> : null}
          {error ? <div className={styles.message}>{t('files.readError')}</div> : null}
          {!loading && !error
            ? entries.map((entry) => {
                if (entry.is_dir) {
                  return (
                    <DirectoryNode
                      key={entry.path}
                      projectId={projectId}
                      path={entry.path}
                      name={entry.name}
                      depth={depth + 1}
                      reloadKey={reloadKey}
                      gitIndex={gitIndex}
                      onOpen={onOpen}
                      onPreview={onPreview}
                      onOpenMarkdownSidebar={onOpenMarkdownSidebar}
                      onContextMenu={onContextMenu}
                    />
                  )
                }

                const fileGit = getGitEntryStatus(gitIndex, entry.path, false)
                const fileKindClass = fileGit ? styles[`git_${fileGit.kind}`] : ''
                const fileBadgeClass = fileGit ? styles[`badge_${fileGit.kind}`] : ''
                const fileBadge = fileGit && 'badge' in fileGit ? fileGit.badge : ''
                const fileTitle = fileGit
                  ? `${t('files.dragHint', { path: entry.path })} (${t(fileGit.labelKey)})`
                  : t('files.dragHint', { path: entry.path })

                return (
                  <div
                    key={entry.path}
                    className={`${styles.row} ${fileKindClass}`}
                    style={{ paddingLeft: 22 + depth * 14 }}
                    title={fileTitle}
                    draggable
                    onDragStart={(event) => {
                      writeFileDragPayload(event.dataTransfer, { projectId, path: entry.path })
                    }}
                    onClick={() => void onPreview(entry)}
                    onDoubleClick={() => onOpen(entry)}
                    onContextMenu={(event) => onContextMenu(event, entry)}
                  >
                    <FileIcon fileName={entry.name} size={13} className={styles.fileIcon} />
                    <span className={styles.name}>{entry.name}</span>
                    <span className={styles.rowActions}>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onOpen(entry)
                        }}
                        title={t('files.addToGrid')}
                        aria-label={t('files.addToGrid')}
                      >
                        <LayoutGrid size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          void onPreview(entry)
                        }}
                        title={t('files.preview')}
                        aria-label={t('files.preview')}
                      >
                        <Eye size={12} />
                      </button>
                      {MARKDOWN_PATTERN.test(entry.path) ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onOpenMarkdownSidebar(entry)
                          }}
                          title={t('files.openMarkdownSidebar')}
                          aria-label={t('files.openMarkdownSidebar')}
                        >
                          <PanelRightOpen size={12} />
                        </button>
                      ) : null}
                    </span>
                    {fileGit ? (
                      <span
                        className={`${styles.gitFileBadge} ${fileBadgeClass}`}
                        title={t(fileGit.labelKey)}
                        aria-label={t(fileGit.labelKey)}
                      >
                        {fileBadge}
                      </span>
                    ) : null}
                  </div>
                )
              })
            : null}
        </div>
      ) : null}
    </div>
  )
}

function FilePreviewModal({
  preview,
  onClose,
  onAdd,
  onOpenMarkdownSidebar,
}: {
  preview: Preview | null
  onClose: () => void
  onAdd: () => void
  onOpenMarkdownSidebar: () => void
}) {
  const t = useT()
  const source = preview ? convertFileSrc(preview.path) : ''
  return (
    <Modal
      open={Boolean(preview)}
      onClose={onClose}
      title={preview?.name ?? t('files.preview')}
      width={760}
      footer={
        preview ? (
          <>
            <button type="button" className={styles.modalAction} onClick={onAdd}>
              <LayoutGrid size={14} />
              {t('files.addToGrid')}
            </button>
            {MARKDOWN_PATTERN.test(preview.path) ? (
              <button type="button" className={styles.modalAction} onClick={onOpenMarkdownSidebar}>
                <PanelRightOpen size={14} />
                {t('files.openMarkdownSidebar')}
              </button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {preview ? (
        <div className={styles.previewBody}>
          <div className={styles.previewPath} title={preview.path}>
            {preview.path}
          </div>
          {IMAGE_PATTERN.test(preview.path) ? <img src={source} alt={preview.name} /> : null}
          {VIDEO_PATTERN.test(preview.path) ? <video src={source} controls /> : null}
          {PDF_PATTERN.test(preview.path) ? <iframe src={source} title={preview.name} /> : null}
          {!IMAGE_PATTERN.test(preview.path) &&
          !VIDEO_PATTERN.test(preview.path) &&
          !PDF_PATTERN.test(preview.path) ? (
            preview.error ? (
              <div className={styles.previewMessage}>{preview.error}</div>
            ) : preview.content === null ? (
              <div className={styles.previewMessage}>{t('files.loadingPreview')}</div>
            ) : (
              <pre>{preview.content}</pre>
            )
          ) : null}
        </div>
      ) : null}
    </Modal>
  )
}

function rootName(path: string): string {
  return basename(path) || path
}
