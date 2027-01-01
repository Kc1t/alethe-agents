import { Bug, ChartNoAxesColumn, Flame, Gauge } from 'lucide-react'
import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import { codexHeadlineWindow } from '../../lib/tauri'
import { useHomeAgentsStore } from '../../stores/homeAgentsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import styles from './HomeFooter.module.css'
import { useHomeStreak } from './useHomeStreak'

const PROVIDER_LABELS = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  kimi: 'Kimi Code',
  opencode: 'OpenCode',
  openrouter: 'OpenRouter',
}

type Props = { className: string }
export function HomeFooter({ className }: Props): ReactElement {
  const t = useT()
  const streak = useHomeStreak()
  const open = useUiStore((s) => s.openModal_)
  const preferences = useProjectsStore((s) => s.preferences)
  const installed = useHomeAgentsStore((s) => s.installed)
  const claude = useUiStore((s) => s.claudeUsage)
  const codex = useUiStore((s) => s.codexUsage)
  const antigravity = useUiStore((s) => s.antigravityUsage)
  const kimi = useUiStore((s) => s.kimiUsage)
  const opencode = useUiStore((s) => s.opencodeUsage)
  const openrouter = useUiStore((s) => s.openrouterUsage)
  const windows = [
    {
      agent: 'claude' as const,
      on: preferences.usageAccess.claude && preferences.usageShowClaude,
      value: claude?.five_hour.utilization,
    },
    {
      agent: 'codex' as const,
      on: preferences.usageAccess.codex && preferences.usageShowCodex,
      value: codex ? codexHeadlineWindow(codex).used_percent : undefined,
    },
    {
      agent: 'antigravity' as const,
      on: preferences.usageAccess.antigravity && preferences.usageShowAntigravity,
      value: antigravity?.status === 'ready' ? antigravity.used_percent : undefined,
    },
    {
      agent: 'kimi' as const,
      on: preferences.usageAccess.kimi && preferences.usageShowKimi,
      value: kimi?.status === 'ready' ? kimi.windows[0]?.used_percent : undefined,
    },
    {
      agent: 'opencode' as const,
      on: preferences.usageAccess.opencode && preferences.usageShowOpenCode,
      value: opencode?.status === 'ready' ? opencode.windows[0]?.used_percent : undefined,
    },
    {
      agent: 'openrouter' as const,
      on: preferences.usageAccess.openrouter && preferences.usageShowOpenRouter,
      value: openrouter?.status === 'ready' ? openrouter.headline?.used_percent : undefined,
    },
  ].filter((window) => window.on && window.value !== undefined)
  return (
    <footer className={className}>
      {windows.map(({ agent, value = 0 }) => (
        <span className={styles.usage} key={agent} title={PROVIDER_LABELS[agent]}>
          <AgentIcon type={agent} size={14} theme={preferences.uiTheme} />
          <span
            className={styles.bar}
            role="meter"
            aria-label={PROVIDER_LABELS[agent]}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(value)}
          >
            <span
              style={{
                width: `${Math.min(100, Math.max(0, value))}%`,
                background: `var(--agent-${agent}, var(--fg-muted))`,
              }}
            />
          </span>
          {Math.round(value)}%
        </span>
      ))}
      {!Object.values(preferences.usageAccess).some(Boolean) && installed.length > 0 && (
        <Button variant="link" className={styles.link} onClick={() => open('aiUsage')}>
          <Gauge size={14} aria-hidden="true" />
          {t('home.usageRemaining')}
        </Button>
      )}
      {streak !== null && streak >= 2 && (
        <span className={styles.usage}>
          <Flame size={14} aria-hidden="true" />
          {t('home.streak', { n: streak })}
        </span>
      )}
      <Button variant="link" className={styles.link} onClick={() => open('homeUsage')}>
        <ChartNoAxesColumn size={14} aria-hidden="true" />
        {t('home.usageTime')}
      </Button>
      <Button className={styles.report} size="sm" onClick={() => open('report')}>
        <Bug size={14} aria-hidden="true" />
        {t('home.reportBug')}
      </Button>
    </footer>
  )
}
