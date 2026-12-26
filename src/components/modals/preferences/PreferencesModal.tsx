import * as Dialog from '@radix-ui/react-dialog'
import {
  Activity,
  Archive,
  Blocks,
  Brain,
  ChevronRight,
  Info,
  Mic,
  MonitorPlay,
  Palette,
  Plug,
  Puzzle,
  Route,
  Search,
  ShieldCheck,
  TerminalSquare,
  UserRound,
  Workflow,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { settingsContributions, useContributions, usePlugins } from '../../../lib/plugins'
import { getProfileImageUrl, getProfileInitial } from '../../../lib/projects/profile'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { ErrorBoundary } from '../../ErrorBoundary'
import { Button } from '../../ui/Button'
import { AccountPage } from './AccountPage'
import { AiMemoryPage } from './AiMemoryPage'
import { AppearancePage } from './AppearancePage'
import { ContributedSettings } from './ContributedSettings'
import { FeaturesPage } from './FeaturesPage'
import { IntegrationsPage } from './IntegrationsPage'
import { OrganizationPage } from './OrganizationPage'
import type { PlaybooksGuard } from './playbooks/context'
import type { Category, CategoryId, SearchItem } from './preferences.types'
import { PreferencesHeaderActions } from './PreferencesHeaderActions'
import styles from './PreferencesModal.module.css'
import { buildSearchItems } from './preferencesSearchItems'
import { Avatar } from './primitives'
import { RemoteControlPage } from './RemoteControlPage'
import { TerminalPage } from './TerminalPage'
import { TutorialsPage } from './TutorialsPage'
import { usePreferencesWindowSize } from './usePreferencesWindowSize'
import { useScrollToSettingTarget } from './useSettingTarget'
import { VoicePage } from './voice/VoicePage'

const AboutPage = lazy(() =>
  import('./AboutPage').then((module) => ({ default: module.AboutPage })),
)
const MultiagentPage = lazy(() =>
  import('./MultiagentPage').then((module) => ({ default: module.MultiagentPage })),
)
const OrchestrationPage = lazy(() =>
  import('./OrchestrationPage').then((module) => ({
    default: module.OrchestrationPage,
  })),
)
const PlaybooksPage = lazy(() =>
  import('./playbooks/PlaybooksPage').then((module) => ({
    default: module.PlaybooksPage,
  })),
)
const PluginsPage = lazy(() =>
  import('./PluginsPage').then((module) => ({ default: module.PluginsPage })),
)

export function PreferencesModal() {
  const open = useUiStore((state) => state.openModal === 'preferences')
  return open ? <OpenPreferencesModal /> : null
}

function OpenPreferencesModal() {
  const t = useT()
  const closeModal = useUiStore((state) => state.closeModal)
  const openModal = useUiStore((state) => state.openModal_)
  const modalContext = useUiStore((state) => state.modalContext)
  const windowSize = usePreferencesWindowSize(modalContext?.category)
  const language = useProjectsStore((state) => state.preferences.language)
  const avatarUrl = useProjectsStore((state) => getProfileImageUrl(state.preferences))
  const profileName = useProjectsStore((state) => state.preferences.displayName)
  const enabledCount = useProjectsStore(
    (state) => Object.values(state.preferences.enabledAgents).filter(Boolean).length,
  )
  const [category, setCategory] = useState<CategoryId>(
    () => (modalContext?.category as CategoryId) ?? 'account',
  )
  const [query, setQuery] = useState('')
  const [resultCursor, setResultCursor] = useState(0)
  const [pendingTarget, setPendingTarget] = useState<string | null>(null)
  const [playbookFocus, setPlaybookFocus] = useState<string | null>(null)
  const contributedSettings = useContributions(settingsContributions)
  const contentRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const playbooksGuard = useRef<PlaybooksGuard | null>(null)
  const [leaving, setLeaving] = useState<{ go: () => void; canSave: boolean } | null>(null)
  const [leaveSaving, setLeaveSaving] = useState(false)

  const leave = useCallback((go: () => void) => {
    const guard = playbooksGuard.current
    if (guard?.dirty()) setLeaving({ go, canSave: guard.canSave() })
    else go()
  }, [])

  const switchCategory = useCallback(
    (next: CategoryId) => {
      if (next === category) return
      leave(() => {
        setPendingTarget(null)
        setCategory(next)
        contentRef.current?.scrollTo({ top: 0 })
      })
    },
    [category, leave],
  )

  const onManageAccounts = useCallback(() => openModal('profiles'), [openModal])

  const finishLeaving = async (save: boolean) => {
    if (!leaving) return
    if (save) {
      setLeaveSaving(true)
      const saved = (await playbooksGuard.current?.save()) ?? false
      setLeaveSaving(false)
      if (!saved) return
    }
    const { go } = leaving
    setLeaving(null)
    go()
  }

  const plugins = usePlugins()
  const hasVoicePlugin = plugins.some(
    (entry) => entry.enabled && entry.manifest.capabilities.some((cap) => cap.startsWith('voice')),
  )
  const allCategories = useMemo<Category[]>(
    () => [
      {
        id: 'account',
        label: t('prefs.categoryAccount'),
        description: t('prefs.categoryAccountDesc'),
        Icon: UserRound,
      },
      {
        id: 'organization',
        label: t('prefs.categoryOrganization'),
        description: t('prefs.categoryOrganizationDesc'),
        Icon: Archive,
      },
      {
        id: 'appearance',
        label: t('prefs.categoryAppearance'),
        description: t('prefs.categoryAppearanceDesc'),
        Icon: Palette,
      },
      {
        id: 'remoteControl',
        label: t('prefs.categoryRemoteControl'),
        description: t('prefs.categoryRemoteControlDesc'),
        Icon: ShieldCheck,
      },
      {
        id: 'features',
        label: t('prefs.features'),
        description: t('prefs.featuresDesc'),
        Icon: Blocks,
      },
      {
        id: 'aiMemory',
        label: t('prefs.categoryAiMemory'),
        description: t('prefs.categoryAiMemoryDesc'),
        Icon: Brain,
      },
      {
        id: 'plugins',
        label: t('prefs.categoryPlugins'),
        description: t('prefs.categoryPluginsDesc'),
        Icon: Puzzle,
      },
      {
        id: 'voice',
        label: t('prefs.categoryVoice'),
        description: t('prefs.categoryVoiceDesc'),
        Icon: Mic,
      },
      {
        id: 'terminal',
        label: t('prefs.categoryTerminal'),
        description: t('prefs.categoryTerminalDesc'),
        Icon: TerminalSquare,
      },
      {
        id: 'integrations',
        label: t('prefs.categoryIntegrations'),
        description: t('prefs.categoryIntegrationsDesc'),
        Icon: Plug,
      },
      {
        id: 'orchestration',
        label: t('prefs.categoryOrchestration'),
        description: t('prefs.categoryOrchestrationDesc'),
        Icon: Workflow,
      },
      {
        id: 'playbooks',
        label: t('prefs.categoryPlaybooks'),
        description: t('prefs.categoryPlaybooksDesc'),
        Icon: Route,
      },
      {
        id: 'multiagent',
        label: t('prefs.categoryMultiagent'),
        description: t('prefs.categoryMultiagentDesc'),
        Icon: Activity,
      },
      {
        id: 'tutorials',
        label: t('prefs.categoryTutorials'),
        description: t('prefs.categoryTutorialsDesc'),
        Icon: MonitorPlay,
      },
      {
        id: 'about',
        label: t('prefs.categoryAbout'),
        description: t('prefs.categoryAboutDesc'),
        Icon: Info,
      },
    ],
    [t],
  )

  const categories = useMemo(
    () => (hasVoicePlugin ? allCategories : allCategories.filter((item) => item.id !== 'voice')),
    [allCategories, hasVoicePlugin],
  )

  const allSearchItems = useMemo<SearchItem[]>(
    () => buildSearchItems(t, contributedSettings),
    [contributedSettings, t],
  )

  const searchItems = useMemo(
    () =>
      allSearchItems
        .filter((item) => hasVoicePlugin || item.category !== 'voice')
        .map((item) => ({
          ...item,
          searchText: (item.label + ' ' + item.description + ' ' + item.keywords).toLocaleLowerCase(
            language,
          ),
        })),
    [allSearchItems, hasVoicePlugin, language],
  )

  const results = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase(language)
    if (!normalized) return []
    return searchItems.filter((item) => item.searchText.includes(normalized))
  }, [language, query, searchItems])

  const activeCategory = categories.find((item) => item.id === category) ?? categories[0]
  const page = activeCategory.id
  const displayName = profileName || t('profile.fallbackName')
  const initial = getProfileInitial(displayName)

  useEffect(() => {
    const initial = (modalContext?.category as CategoryId) ?? 'account'
    setCategory(initial)
    setQuery('')
    setResultCursor(0)
    // A caller can open the modal on one specific setting, the same way a search result does.
    setPendingTarget(typeof modalContext?.target === 'string' ? modalContext.target : null)
  }, [modalContext])

  useScrollToSettingTarget(contentRef, pendingTarget, page, setPendingTarget)

  const openSearchResult = (item: SearchItem) =>
    leave(() => {
      setCategory(item.category)
      setPendingTarget(item.target)
      setQuery('')
    })

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && results.length > 0) {
      event.preventDefault()
      setResultCursor((cursor) => (cursor + 1) % results.length)
    } else if (event.key === 'ArrowUp' && results.length > 0) {
      event.preventDefault()
      setResultCursor((cursor) => (cursor - 1 + results.length) % results.length)
    } else if (event.key === 'Enter' && results[resultCursor]) {
      event.preventDefault()
      openSearchResult(results[resultCursor])
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      event.stopPropagation()
      setQuery('')
    }
  }

  const pageContent = useMemo(
    () => (
      <ErrorBoundary key={page} label="preferences-page">
        <Suspense
          fallback={
            <div className={styles.emptyState} role="status">
              {t('ui.markdown.loading')}
            </div>
          }
        >
          {page === 'account' ? (
            <AccountPage
              avatarUrl={avatarUrl}
              initial={initial}
              onManageAccounts={onManageAccounts}
            />
          ) : null}
          {page === 'appearance' ? <AppearancePage /> : null}
          {page === 'features' ? <FeaturesPage /> : null}
          {page === 'aiMemory' ? <AiMemoryPage /> : null}
          {page === 'plugins' ? <PluginsPage /> : null}
          {page === 'voice' ? (
            <>
              <VoicePage />
              <ContributedSettings category="voice" />
            </>
          ) : null}
          {page === 'terminal' ? <TerminalPage enabledCount={enabledCount} /> : null}
          {page === 'integrations' ? <IntegrationsPage /> : null}
          {page === 'multiagent' ? <MultiagentPage /> : null}
          {page === 'orchestration' ? (
            <OrchestrationPage
              onOpenPlaybooks={(playbook) => {
                setPlaybookFocus(playbook ?? null)
                switchCategory('playbooks')
              }}
              settingTarget={pendingTarget}
            />
          ) : null}
          {page === 'playbooks' ? (
            <PlaybooksPage
              guard={playbooksGuard}
              initialPlaybook={playbookFocus}
              onOpenOrchestration={() => switchCategory('orchestration')}
            />
          ) : null}
          {page === 'organization' ? <OrganizationPage /> : null}
          {page === 'tutorials' ? <TutorialsPage /> : null}
          {page === 'about' ? <AboutPage /> : null}
          {page === 'remoteControl' ? <RemoteControlPage /> : null}
        </Suspense>
      </ErrorBoundary>
    ),
    [
      page,
      avatarUrl,
      initial,
      onManageAccounts,
      enabledCount,
      switchCategory,
      pendingTarget,
      playbookFocus,
      t,
    ],
  )

  return (
    <Dialog.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !leaving) leave(closeModal)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          ref={dialogRef}
          className={`${styles.dialog} ${windowSize.expanded ? styles.dialogExpanded : ''}`}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            if (document.querySelector('[data-alethe-dropdown-menu]')) {
              event.preventDefault()
              return
            }
            if (leaving) {
              event.preventDefault()
              if (!leaveSaving) setLeaving(null)
              return
            }
            const target = event.target instanceof Element ? event.target : null
            if (page === 'playbooks' && target?.closest('[data-playbooks-editor]')) {
              event.preventDefault()
              playbooksGuard.current?.escape()
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const input =
              dialogRef.current?.querySelector<HTMLInputElement>('[data-settings-search]')
            input?.focus()
          }}
        >
          <Dialog.Title className={styles.srOnly}>{t('prefs.title')}</Dialog.Title>

          <aside className={styles.sidebar}>
            <button
              type="button"
              className={styles.profileButton}
              onClick={() => switchCategory('account')}
            >
              <Avatar url={avatarUrl} initial={initial} />
              <span className={styles.profileCopy}>
                <strong>{displayName}</strong>
                <span>{t('prefs.editProfile')}</span>
              </span>
              <ChevronRight size={14} />
            </button>

            <div className={styles.searchWrap}>
              <Search size={15} aria-hidden />
              <input
                data-settings-search
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setResultCursor(0)
                }}
                onKeyDown={onSearchKeyDown}
                placeholder={t('prefs.searchPlaceholder')}
                aria-label={t('prefs.searchPlaceholder')}
                aria-expanded={Boolean(query)}
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t('prefs.clearSearch')}
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            {query ? (
              <div className={styles.searchResults} role="listbox">
                {results.length > 0 ? (
                  results.map((item, index) => (
                    <button
                      key={`${item.category}:${item.target}`}
                      type="button"
                      role="option"
                      aria-selected={index === resultCursor}
                      className={index === resultCursor ? styles.searchResultActive : undefined}
                      onMouseEnter={() => setResultCursor(index)}
                      onClick={() => openSearchResult(item)}
                    >
                      <strong>{item.label}</strong>
                      <span>{categories.find((entry) => entry.id === item.category)?.label}</span>
                    </button>
                  ))
                ) : (
                  <div className={styles.searchEmpty}>{t('prefs.noSearchResults')}</div>
                )}
              </div>
            ) : (
              <nav className={styles.nav} aria-label={t('prefs.title')}>
                <span className={styles.navLabel}>{t('prefs.settingsLabel')}</span>
                {categories.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={page === id ? styles.navActive : undefined}
                    aria-current={page === id ? 'page' : undefined}
                    onClick={() => switchCategory(id)}
                  >
                    <Icon size={16} />
                    <span className={styles.navLabelText}>{label}</span>
                  </button>
                ))}
              </nav>
            )}
          </aside>

          <main className={styles.main}>
            <header className={styles.header}>
              <div className={styles.headerInner}>
                <div>
                  <h1>{activeCategory.label}</h1>
                  <p>{activeCategory.description}</p>
                </div>
                <PreferencesHeaderActions windowSize={windowSize} />
              </div>
            </header>

            <div
              ref={contentRef}
              className={page === 'playbooks' ? styles.contentFill : styles.content}
            >
              <div className={page === 'playbooks' ? styles.contentFillInner : styles.contentInner}>
                {pageContent}
              </div>
            </div>
          </main>
          {leaving ? (
            <div className={styles.leaveBackdrop}>
              <div
                className={styles.leaveDialog}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="playbooks-leave-title"
                aria-describedby="playbooks-leave-body"
              >
                <h2 id="playbooks-leave-title">{t('playbooks.leaveTitle')}</h2>
                <p id="playbooks-leave-body">
                  {leaving.canSave ? t('playbooks.leaveBody') : t('playbooks.leaveBodyBlocked')}
                </p>
                <div className={styles.leaveActions}>
                  <Button
                    variant="link"
                    type="button"
                    disabled={leaveSaving}
                    autoFocus
                    onClick={() => setLeaving(null)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    disabled={leaveSaving}
                    onClick={() => void finishLeaving(false)}
                  >
                    {t('playbooks.leaveDiscard')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    type="button"
                    disabled={!leaving.canSave || leaveSaving}
                    onClick={() => void finishLeaving(true)}
                  >
                    {leaveSaving ? t('playbooks.saving') : t('playbooks.leaveSave')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
