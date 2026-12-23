import {
  AppWindow,
  ArrowUpRight,
  CodeXml,
  Copy,
  ExternalLink,
  FileText,
  LayoutGrid,
} from 'lucide-react'
import { type MouseEvent, type ReactNode, useContext, useRef, useState } from 'react'

import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { normalizeBrowserUrl } from '../../lib/browser/browserUrl'
import { getLocale, translate, useT } from '../../lib/i18n'
import { openInBrowser, writeClipboardText } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { LinkMenu, type LinkMenuItem } from '../ui/LinkMenu'
import { type LinkMenuPosition, linkMenuPosition } from '../ui/LinkMenu/linkMenuPosition'
import { ChatMediaContext } from './chatLightbox'
import styles from './ChatLink.module.css'
import { localFileTarget, openChatFile, openFileInVscode } from './chatPaths'

const EXTERNAL_LINK = /^https?:\/\//i

async function openExternal(target: string): Promise<void> {
  try {
    await openInBrowser(target)
  } catch (err) {
    useUiStore.getState().pushToast({
      title: translate(getLocale(), 'xterm.toastOpenBrowserFail'),
      body: String(err),
    })
  }
}

async function copyTarget(target: string): Promise<void> {
  try {
    await writeClipboardText(target)
    useUiStore
      .getState()
      .pushToast({ title: translate(getLocale(), 'xterm.toastCopied'), body: target })
  } catch (err) {
    useUiStore.getState().pushToast({
      title: translate(getLocale(), 'xterm.toastCopyFail'),
      body: String(err),
    })
  }
}

function openInGrid(projectId: string, target: string): void {
  const url = normalizeBrowserUrl(target)
  if (!url) return
  useProjectsStore.getState().createWebPane(projectId, { url })
  useUiStore.getState().setActiveView('workspace')
}

type ChatLinkProps = { href?: string; children: ReactNode }

export function ChatLink({ href, children }: ChatLinkProps): ReactNode {
  const t = useT()
  const projectId = useProjectsStore((s) => s.activeProjectId)
  const scope = useContext(ChatMediaContext)
  const [menu, setMenu] = useState<LinkMenuPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const close = () => setMenu(null)
  useOnClickOutside(menuRef, close, menu !== null)
  useOnEscape(close, menu !== null, { capture: true })

  if (!href) return <span>{children}</span>
  const external = EXTERNAL_LINK.test(href)
  const filePath = external ? null : localFileTarget(href, scope.cwd)
  const host = { paneId: scope.paneId, projectId: scope.projectId }

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (external && (event.ctrlKey || event.metaKey)) {
      void openExternal(href)
      return
    }
    if (filePath && (event.ctrlKey || event.metaKey)) {
      openFileInVscode(filePath, '')
      return
    }
    setMenu(menu ? null : linkMenuPosition(event.currentTarget.getBoundingClientRect()))
  }

  const items: LinkMenuItem[] = []
  if (external && projectId) {
    items.push({
      id: 'grid',
      icon: <LayoutGrid size={15} />,
      label: t('xterm.openInGrid'),
      onSelect: () => openInGrid(projectId, href),
    })
  }
  if (external) {
    items.push(
      {
        id: 'app',
        icon: <AppWindow size={15} />,
        label: t('xterm.openInApp'),
        onSelect: () => useUiStore.getState().openLinkViewer(href),
      },
      {
        id: 'browser',
        icon: <ExternalLink size={15} />,
        label: t('xterm.openInBrowser'),
        onSelect: () => void openExternal(href),
      },
    )
  }
  if (filePath) {
    items.push(
      {
        id: 'file',
        icon: <FileText size={15} />,
        label: t('chatMode.tool.openInApp'),
        onSelect: () => openChatFile(filePath, '', host),
      },
      {
        id: 'vscode',
        icon: <CodeXml size={15} />,
        label: t('ui.terminal.openInVscode'),
        onSelect: () => openFileInVscode(filePath, ''),
      },
    )
  }
  items.push({
    id: 'copy',
    icon: <Copy size={15} />,
    label: t('xterm.copy'),
    onSelect: () => void copyTarget(href),
  })

  return (
    <>
      <a
        href={href}
        className={styles.link}
        title={filePath ? `${href}\n${t('chatMode.tool.openInAppHint')}` : href}
        onClick={onClick}
      >
        {children}
        {external ? <ArrowUpRight size={12} className={styles.icon} aria-hidden /> : null}
      </a>
      {menu ? (
        <LinkMenu
          ref={menuRef}
          text={href}
          position={menu}
          items={items}
          label={t('xterm.linkMenu')}
          closeLabel={t('common.close')}
          onClose={close}
        />
      ) : null}
    </>
  )
}
