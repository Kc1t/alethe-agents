import { Check, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { DEFAULT_PREFERENCES } from '../../../lib/types'
import { getCachedAntigravityUsage } from '../../../lib/usage/antigravityUsageCache'
import { loadClaudeUsage } from '../../../lib/usage/claudeUsageCache'
import { getCachedCodexUsage } from '../../../lib/usage/codexUsageCache'
import { getCachedKimiUsage } from '../../../lib/usage/kimiUsageCache'
import { getCachedOpenCodeUsage } from '../../../lib/usage/opencodeUsageCache'
import { getCachedOpenRouterUsage } from '../../../lib/usage/openrouterUsageCache'
import { USAGE_PROVIDERS } from '../../../lib/usage/usageProviders'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { UsageStrip } from '../../HomeView/UsageStrip'
import { UsageProviderIcon } from '../../icons/UsageProviderIcon'
import { Modal } from '../../ui/Modal'
import styles from './AiUsageModal.module.css'

function VisibilitySwitch({ checked, onToggle }: { checked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-on={checked ? 'true' : 'false'}
      className={styles.switch}
      onClick={onToggle}
    >
      <span className={styles.switchKnob}>{checked ? <Check size={11} /> : null}</span>
    </button>
  )
}

function UsageVisibilityEditor() {
  const t = useT()
  const preferences = useProjectsStore((state) => state.preferences)
  const setPreferences = useProjectsStore((state) => state.setPreferences)

  return (
    <div className={styles.customizePanel}>
      <div className={`${styles.customizeRow} ${styles.customizeRowHead}`}>
        <span className={styles.customizeName} />
        <span className={styles.customizeToggleLabel}>{t('usageModal.showInUsagePanel')}</span>
        <span className={styles.customizeToggleLabel}>{t('usageModal.showInTopbar')}</span>
      </div>
      {USAGE_PROVIDERS.map((provider) => {
        const usageOn =
          preferences[provider.usagePrefKey] ?? DEFAULT_PREFERENCES[provider.usagePrefKey]
        const topbarOn =
          preferences[provider.topbarPrefKey] ?? DEFAULT_PREFERENCES[provider.topbarPrefKey]
        return (
          <div key={provider.id} className={styles.customizeRow}>
            <span className={styles.customizeName}>
              <UsageProviderIcon provider={provider} size={16} theme={preferences.uiTheme} />
              {provider.label}
            </span>
            <VisibilitySwitch
              checked={usageOn}
              onToggle={() => setPreferences({ [provider.usagePrefKey]: !usageOn })}
            />
            <VisibilitySwitch
              checked={topbarOn}
              onToggle={() => setPreferences({ [provider.topbarPrefKey]: !topbarOn })}
            />
          </div>
        )
      })}
    </div>
  )
}

export function AiUsageModal() {
  const t = useT()
  const open = useUiStore((state) => state.openModal === 'aiUsage')
  const closeModal = useUiStore((state) => state.closeModal)
  const setCodexUsage = useUiStore((state) => state.setCodexUsage)
  const setAntigravityUsage = useUiStore((state) => state.setAntigravityUsage)
  const setKimiUsage = useUiStore((state) => state.setKimiUsage)
  const setOpenCodeUsage = useUiStore((state) => state.setOpenCodeUsage)
  const setOpenRouterUsage = useUiStore((state) => state.setOpenRouterUsage)
  const claudeAccess = useProjectsStore((state) => state.preferences.usageAccess.claude)
  const codexAccess = useProjectsStore((state) => state.preferences.usageAccess.codex)
  const antigravityAccess = useProjectsStore((state) => state.preferences.usageAccess.antigravity)
  const kimiAccess = useProjectsStore((state) => state.preferences.usageAccess.kimi)
  const opencodeAccess = useProjectsStore((state) => state.preferences.usageAccess.opencode)
  const openrouterAccess = useProjectsStore((state) => state.preferences.usageAccess.openrouter)
  const preferences = useProjectsStore((state) => state.preferences)
  const [editing, setEditing] = useState(false)

  const visibleProviders = USAGE_PROVIDERS.filter(
    (provider) => preferences[provider.usagePrefKey],
  ).length
  // The card grid needs ~300px per provider to stay readable; grow the modal so
  // four or more providers still fit side by side instead of wrapping a lone card.
  const width = visibleProviders <= 3 ? 920 : Math.min(920 + (visibleProviders - 3) * 300, 1600)

  // Opening the modal refreshes only the providers whose usage reading is on.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    // Claude writes its own result: a refused refresh keeps the last reading instead of blanking it.
    if (claudeAccess) void loadClaudeUsage(true)
    if (codexAccess) {
      void getCachedCodexUsage(true).then(
        (usage) => !cancelled && setCodexUsage(usage),
        () => !cancelled && setCodexUsage(null),
      )
    }
    if (antigravityAccess) {
      void getCachedAntigravityUsage(true).then(
        (usage) => !cancelled && setAntigravityUsage(usage),
        () => !cancelled && setAntigravityUsage(null),
      )
    }
    if (kimiAccess) {
      void getCachedKimiUsage(true).then(
        (usage) => !cancelled && setKimiUsage(usage),
        () => !cancelled && setKimiUsage(null),
      )
    }
    if (opencodeAccess) {
      void getCachedOpenCodeUsage(true).then(
        (usage) => !cancelled && setOpenCodeUsage(usage),
        () => !cancelled && setOpenCodeUsage(null),
      )
    }
    if (openrouterAccess) {
      void getCachedOpenRouterUsage(true).then(
        (usage) => !cancelled && setOpenRouterUsage(usage),
        () => !cancelled && setOpenRouterUsage(null),
      )
    }
    return () => {
      cancelled = true
    }
  }, [
    open,
    claudeAccess,
    codexAccess,
    antigravityAccess,
    kimiAccess,
    opencodeAccess,
    openrouterAccess,
    setAntigravityUsage,
    setCodexUsage,
    setKimiUsage,
    setOpenCodeUsage,
    setOpenRouterUsage,
  ])

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('usageModal.title')}
      width={width}
      headerAction={
        <button
          type="button"
          className={`${styles.customizeButton} ${editing ? styles.customizeButtonActive : ''}`}
          aria-label={t('usageModal.customize')}
          aria-pressed={editing}
          onClick={() => setEditing((value) => !value)}
        >
          <Settings2 size={15} />
        </button>
      }
    >
      <p className={styles.description}>{t('usageModal.description')}</p>
      {editing ? <UsageVisibilityEditor /> : null}
      <UsageStrip showActivity={false} showResetCreditAction />
    </Modal>
  )
}
