import { CircleDot, Github, PackageOpen } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { openInBrowser } from '../../lib/tauri'
import { useUiStore } from '../../stores/uiStore'
import styles from './HomeFooter.module.css'
import { HomeKbd } from './HomeKbd'

const REPOSITORY_URL = 'https://github.com/Kc1t/alethe-agents'
const ISSUES_URL = `${REPOSITORY_URL}/issues`
const RELEASES_URL = `${REPOSITORY_URL}/releases`

type Props = {
  className: string
}

/** Home's footer: links to the repository and a few keyboard shortcuts. */
export function HomeFooter({ className }: Props) {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)
  return (
    <footer className={className}>
      <div className={styles.footerLinks}>
        <FooterLink
          icon={<Github size={13} />}
          label={t('home.repository')}
          onClick={() => void openInBrowser(REPOSITORY_URL)}
        />
        <FooterLink
          icon={<CircleDot size={13} />}
          label={t('home.issues')}
          onClick={() => void openInBrowser(ISSUES_URL)}
        />
        <FooterLink
          icon={<PackageOpen size={13} />}
          label={t('home.releases')}
          onClick={() => void openInBrowser(RELEASES_URL)}
        />
      </div>
      <div className={styles.footerShortcuts}>
        <FooterShortcut
          keys="Ctrl+P"
          label={t('home.searchShortcut')}
          onClick={() => openModal('findJump')}
        />
        <FooterShortcut keys="Ctrl+K" label={t('home.commandShortcut')} />
        <FooterShortcut keys="?" label={t('home.helpShortcut')} />
      </div>
    </footer>
  )
}

function FooterShortcut({
  keys,
  label,
  onClick,
}: {
  keys: string
  label: string
  onClick?: () => void
}) {
  return (
    <button type="button" className={styles.footerShortcut} onClick={onClick}>
      <HomeKbd>{keys}</HomeKbd>
      <span>{label}</span>
    </button>
  )
}

function FooterLink({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
}) {
  return (
    <button type="button" className={styles.footerLink} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  )
}
