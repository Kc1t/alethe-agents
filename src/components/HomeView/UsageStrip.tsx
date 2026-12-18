import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ActivityGraph } from './ActivityGraph'
import { OpenRouterCard } from './OpenRouterUsageCard'
import { AntigravityCard, ClaudeCard, CodexCard, KimiCard } from './ProviderUsageCards'
import { UsageOffCard } from './UsageCard'
import styles from './UsageStrip.module.css'

export function UsageStrip({
  showActivity = true,
  showResetCreditAction = false,
}: {
  showActivity?: boolean
  showResetCreditAction?: boolean
}) {
  const t = useT()
  const claudeUsage = useUiStore((s) => s.claudeUsage)
  const codexUsage = useUiStore((s) => s.codexUsage)
  const antigravityUsage = useUiStore((s) => s.antigravityUsage)
  const openrouterUsage = useUiStore((s) => s.openrouterUsage)
  const showClaude = useProjectsStore((s) => s.preferences.usageShowClaude)
  const showCodex = useProjectsStore((s) => s.preferences.usageShowCodex)
  const showAntigravity = useProjectsStore((s) => s.preferences.usageShowAntigravity)
  const showKimi = useProjectsStore((s) => s.preferences.usageShowKimi ?? true)
  const showOpenRouter = useProjectsStore((s) => s.preferences.usageShowOpenRouter)
  const access = useProjectsStore((s) => s.preferences.usageAccess)

  if (!showClaude && !showCodex && !showAntigravity && !showKimi && !showOpenRouter) {
    return (
      <div className={`${styles.usageStrip} ${showActivity ? '' : styles.usageStripTwo}`}>
        <div className={styles.usageEmpty}>{t('usageModal.allHidden')}</div>
      </div>
    )
  }

  return (
    <div className={`${styles.usageStrip} ${showActivity ? '' : styles.usageStripTwo}`}>
      {!showClaude ? null : access.claude ? (
        <ClaudeCard usage={claudeUsage} />
      ) : (
        <UsageOffCard providerId="claude" />
      )}
      {!showCodex ? null : access.codex ? (
        <CodexCard usage={codexUsage} showResetCreditAction={showResetCreditAction} />
      ) : (
        <UsageOffCard providerId="codex" />
      )}
      {showActivity || !showAntigravity ? null : access.antigravity ? (
        <AntigravityCard usage={antigravityUsage} />
      ) : (
        <UsageOffCard providerId="antigravity" />
      )}
      {!showKimi ? null : access.kimi ? <KimiCard /> : <UsageOffCard providerId="kimi" />}
      {showActivity || !showOpenRouter ? null : access.openrouter ? (
        <OpenRouterCard usage={openrouterUsage} />
      ) : (
        <UsageOffCard providerId="openrouter" />
      )}
      {showActivity ? <ActivityGraph /> : null}
    </div>
  )
}
