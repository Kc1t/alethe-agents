import { AppWindow, ArrowUpRight, Copy, ExternalLink, LayoutGrid } from 'lucide-react'
import { type MouseEvent, type ReactNode, useRef, useState } from 'react'

import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { normalizeBrowserUrl } from '../../lib/browser/browserUrl'
import { getLocale, translate, useT } from '../../lib/i18n'
import { openInBrowser, writeClipboardText } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { LinkMenu, type LinkMenuItem } from '../ui/LinkMenu'
import { type LinkMenuPosition, linkMenuPosition } from '../ui/LinkMenu/linkMenuPosition'
import styles from './ChatLink.module.css'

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
  const [menu, setMenu] = useState<LinkMenuPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const close = () => setMenu(null)
  useOnClickOutside(menuRef, close, menu !== null)
  useOnEscape(close, menu !== null, { capture: true })

  if (!href) return <span>{children}</span>
  const external = EXTERNAL_LINK.test(href)

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (external && (event.ctrlKey || event.metaKey)) {
      void openExternal(href)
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
  items.push({
    id: 'copy',
    icon: <Copy size={15} />,
    label: t('xterm.copy'),
    onSelect: () => void copyTarget(href),
  })

  return (
    <>
      <a href={href} className={styles.link} title={href} onClick={onClick}>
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
