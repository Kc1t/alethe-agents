import { Activity, Minus, Plus, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'

import { cliPathMatchesAgent } from '../../../lib/agents/agentCliPath'
import { agentLabel, resolveAgentCliCommand } from '../../../lib/agents/agentProviders'
import { useT, useTDynamic } from '../../../lib/i18n'
import { pickFile } from '../../../lib/platform/dialog'
import { isWindows } from '../../../lib/platform/platform'
import { countLiveResumablePanes, resetLastSession } from '../../../lib/sessions/resetLastSession'
import {
  AGENT_TYPE_LABELS,
  agentCliCommand,
  type AgentType,
  ALL_AGENT_TYPES,
  DEFAULT_TERMINAL_FONT_FAMILY,
  isShellAgentType,
} from '../../../lib/types'
import { SPAWN_CONCURRENCY_LIMITS, useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { AgentIcon } from '../../icons/AgentIcons'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { Pill, PillGroup } from '../../ui/Pill'
import { CustomAgentsSection } from './CustomAgentsSection'
import preferencesModalStyles from './PreferencesModal.module.css'
import { SettingsSection } from './primitives'
import styles from './TerminalPage.module.css'

// Shells first, then coding agents.
const AGENTS: { id: AgentType; label: string }[] = [
  ...ALL_AGENT_TYPES.filter(isShellAgentType),
  ...ALL_AGENT_TYPES.filter((id) => !isShellAgentType(id)),
].map((id) => ({ id, label: AGENT_TYPE_LABELS[id] }))

export function TerminalPage({ enabledCount }: { enabledCount: number }) {
  const t = useT()
  const tDynamic = useTDynamic()
  const terminalFontFamily = useProjectsStore((state) => state.preferences.terminalFontFamily)
  const spawnConcurrency = useProjectsStore((state) => state.preferences.spawnConcurrency)
  const enabledAgents = useProjectsStore((state) => state.preferences.enabledAgents)
  const terminalTheme = useProjectsStore((state) => state.preferences.terminalTheme)
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const shellPath = useProjectsStore((state) => state.preferences.shellPath)
  const alwaysStartUnrestricted = useProjectsStore(
    (state) => state.preferences.alwaysStartUnrestricted,
  )
  const router9 = useProjectsStore((state) => state.preferences.router9)
  const defaultRuntimeProfile = useProjectsStore((state) => state.preferences.defaultRuntimeProfile)
  const claudeFullscreen = useProjectsStore((state) => state.preferences.claudeFullscreen)
  const paneOpensInProjectTab = useProjectsStore((state) => state.preferences.paneOpensInProjectTab)
  const customAgents = useProjectsStore((state) => state.preferences.customAgents)
  const notifyOnLimitReset = useProjectsStore((state) => state.preferences.notifyOnLimitReset)
  const experimentalAgentPermissionMode = useProjectsStore(
    (state) => state.preferences.experimentalAgentPermissionMode,
  )
  const setAgentEnabled = useProjectsStore((state) => state.setAgentEnabled)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const cliPaths = useProjectsStore((state) => state.cliPaths)
  const setCliPath = useProjectsStore((state) => state.setCliPath)
  const pushToast = useUiStore((state) => state.pushToast)
  const openModal = useUiStore((state) => state.openModal_)
  const [resetting, setResetting] = useState(false)
  const [fontDraft, setFontDraft] = useState(terminalFontFamily)
  const cliAgents = useMemo(
    () => [
      ...AGENTS.filter((agent) => !isShellAgentType(agent.id)),
      ...customAgents.map((custom) => ({
        id: custom.id as AgentType,
        label: custom.label || agentLabel(custom.id),
      })),
    ],
    [customAgents],
  )
  const concurrency = spawnConcurrency
  const setConcurrency = (n: number) =>
    setPreferences({
      spawnConcurrency: Math.min(
        SPAWN_CONCURRENCY_LIMITS.max,
        Math.max(SPAWN_CONCURRENCY_LIMITS.min, n),
      ),
    })

  const onPickCliPath = async (agent: AgentType) => {
    const picked = await pickFile({
      title: t('prefs.cliPathPick', { agent }),
      filters: [
        { name: 'Executable', extensions: ['cmd', 'exe', 'bat', 'ps1'] },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (!picked) return
    if (!cliPathMatchesAgent(agent, picked)) {
      pushToast({
        title: t('prefs.cliPathMismatch'),
        body: t('prefs.cliPathMismatchBody', {
          agent,
          command: resolveAgentCliCommand(agent) ?? agentCliCommand(agent) ?? agent,
        }),
      })
      return
    }
    setCliPath(agent, picked)
  }

  const commitFont = () => {
    const next = fontDraft.trim() || DEFAULT_TERMINAL_FONT_FAMILY
    setFontDraft(next)
    if (next === terminalFontFamily) return
    setPreferences({ terminalFontFamily: next })
    // Mounted terminals reread the font and refit, the way they follow `alethe:zoom-changed`.
    window.dispatchEvent(new CustomEvent('alethe:terminal-font-changed'))
  }

  const onPickShellPath = async () => {
    const picked = await pickFile({
      title: t('prefs.shellPathPick'),
      // A shell is spawned directly, so it has to be an executable — `.cmd`, `.bat` and `.ps1` are
      // scripts an interpreter runs, unlike the agent CLI shims the section below accepts.
      filters: [
        ...(isWindows() ? [{ name: 'Executable', extensions: ['exe'] }] : []),
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (!picked) return
    setPreferences({ shellPath: picked })
  }

  const onResetLastSession = async () => {
    if (resetting) return
    const count = countLiveResumablePanes()
    if (count === 0) {
      pushToast({ title: t('prefs.resetSessionEmpty'), body: t('prefs.resetSessionEmptyBody') })
      return
    }

    if (count > 1 && !window.confirm(t('prefs.resetSessionConfirm', { count }))) return
    setResetting(true)
    try {
      const { resumed, total } = await resetLastSession()
      if (total === 0) {
        pushToast({ title: t('prefs.resetSessionEmpty'), body: t('prefs.resetSessionEmptyBody') })
      } else {
        pushToast({
          title: t('prefs.resetSessionDone'),
          body: t('prefs.resetSessionDoneBody', { count: resumed }),
        })
      }
    } catch (err) {
      pushToast({ title: t('prefs.resetSessionFailed'), body: String(err) })
    } finally {
      setResetting(false)
    }
  }

  return (
    <>
      <SettingsSection
        id="resource-policy"
        title={t('prefs.resourcePolicy')}
        description={t('prefs.resourcePolicyDesc')}
      >
        <div className={styles.resourceControls}>
          <p className={styles.resourceHint}>{t('prefs.resourcePolicyManualHint')}</p>
          <button
            type="button"
            className={preferencesModalStyles.secondaryButton}
            onClick={() => openModal('memoryAnalytics')}
          >
            <Activity size={15} />
            {t('ui.titlebar.openMemoryAnalytics')}
          </button>
        </div>
      </SettingsSection>

      <SettingsSection
        id="spawn-concurrency"
        title={t('prefs.spawnConcurrency')}
        description={t('prefs.spawnConcurrencyDesc')}
      >
        <div className={preferencesModalStyles.zoomControl}>
          <button
            type="button"
            onClick={() => setConcurrency(concurrency - SPAWN_CONCURRENCY_LIMITS.step)}
            disabled={concurrency <= SPAWN_CONCURRENCY_LIMITS.min}
            aria-label={t('prefs.spawnConcurrencyDecrease')}
          >
            <Minus size={15} />
          </button>
          <strong>{concurrency}</strong>
          <button
            type="button"
            onClick={() => setConcurrency(concurrency + SPAWN_CONCURRENCY_LIMITS.step)}
            disabled={concurrency >= SPAWN_CONCURRENCY_LIMITS.max}
            aria-label={t('prefs.spawnConcurrencyIncrease')}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            onClick={() => setConcurrency(3)}
            disabled={concurrency === 3}
            aria-label={t('prefs.spawnConcurrencyReset')}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </SettingsSection>

      <SettingsSection
        id="agents"
        title={t('prefs.enabledAgents', { count: enabledCount })}
        description={t('prefs.agentsDesc')}
      >
        <div className={styles.agentList}>
          {AGENTS.map((agent) => {
            const checked = enabledAgents[agent.id]
            const disabled = checked && enabledCount === 1
            return (
              <label key={agent.id} className={disabled ? styles.agentDisabled : undefined}>
                <span className={styles.agentIcon}>
                  <AgentIcon type={agent.id} size={20} theme={terminalTheme ?? uiTheme} />
                </span>
                <span className={styles.agentCopy}>
                  <strong>{agent.label}</strong>
                  <span>{tDynamic(`agent.${agent.id}.desc`)}</span>
                </span>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={(event) => setAgentEnabled(agent.id, event.target.checked)}
                />
              </label>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection id="shell-path" title={t('prefs.shell')} description={t('prefs.shellDesc')}>
        <div className={styles.shellPathRow}>
          <span className={styles.cliPathValue} title={shellPath ?? undefined}>
            {shellPath ?? t('prefs.cliPathAuto')}
          </span>
          <span className={styles.cliPathActions}>
            <button type="button" onClick={() => void onPickShellPath()}>
              {t('prefs.cliPathSet')}
            </button>
            {shellPath ? (
              <button type="button" onClick={() => setPreferences({ shellPath: null })}>
                {t('prefs.cliPathReset')}
              </button>
            ) : null}
          </span>
        </div>
      </SettingsSection>

      <SettingsSection
        id="terminal-font"
        title={t('prefs.terminalFont')}
        description={t('prefs.terminalFontDesc')}
      >
        <div className={preferencesModalStyles.integrationFields}>
          <label>
            <span>{t('prefs.terminalFontFamily')}</span>
            <Input
              value={fontDraft}
              placeholder={DEFAULT_TERMINAL_FONT_FAMILY}
              // Committing per keystroke would reflow every mounted terminal on partial font names.
              onChange={(event) => setFontDraft(event.target.value)}
              onBlur={commitFont}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              spellCheck={false}
            />
          </label>
        </div>
      </SettingsSection>

      <SettingsSection
        id="new-sessions"
        title={t('prefs.newSessions')}
        description={t('prefs.newSessionsDesc')}
      >
        <label className={styles.checkboxCard}>
          <input
            type="checkbox"
            checked={alwaysStartUnrestricted}
            onChange={(e) => setPreferences({ alwaysStartUnrestricted: e.target.checked })}
          />
          <span>{t('term.alwaysUnrestricted')}</span>
        </label>
        {router9?.enabled ? (
          <label className={styles.checkboxCard}>
            <input
              type="checkbox"
              checked={router9.defaultForNewAgents}
              onChange={(e) =>
                router9 &&
                setPreferences({
                  router9: { ...router9, defaultForNewAgents: e.target.checked },
                })
              }
            />
            <span>{t('router9.alwaysRoute')}</span>
          </label>
        ) : null}
        <Field>
          <FieldLabel as="span">{t('term.runtimeProfile')}</FieldLabel>
          <PillGroup>
            {(['full', 'lean', 'diagnostic'] as const).map((profile) => (
              <Pill
                key={profile}
                type="button"
                selected={(defaultRuntimeProfile ?? 'lean') === profile}
                onClick={() => setPreferences({ defaultRuntimeProfile: profile })}
                title={t(`term.runtimeProfile.${profile}.desc`)}
              >
                {t(`term.runtimeProfile.${profile}`)}
              </Pill>
            ))}
          </PillGroup>
          <FieldHint>{t(`term.runtimeProfile.${defaultRuntimeProfile ?? 'lean'}.desc`)}</FieldHint>
        </Field>
      </SettingsSection>

      <SettingsSection
        id="pane-placement"
        title={t('prefs.panePlacement')}
        description={t('prefs.panePlacementDesc')}
      >
        <label className={styles.checkboxCard}>
          <input
            type="checkbox"
            checked={paneOpensInProjectTab}
            onChange={(e) => setPreferences({ paneOpensInProjectTab: e.target.checked })}
          />
          <span>{t('prefs.panePlacementEnable')}</span>
        </label>
      </SettingsSection>

      <SettingsSection
        id="claude-fullscreen"
        title={t('prefs.claudeFullscreen')}
        description={t('prefs.claudeFullscreenDesc')}
      >
        <label className={styles.checkboxCard}>
          <input
            type="checkbox"
            checked={claudeFullscreen ?? false}
            onChange={(e) => setPreferences({ claudeFullscreen: e.target.checked })}
          />
          <span>{t('prefs.claudeFullscreenEnable')}</span>
        </label>
      </SettingsSection>

      <SettingsSection
        id="custom-agents"
        title={t('prefs.customAgents')}
        description={t('prefs.customAgentsDesc')}
      >
        <CustomAgentsSection enabledCount={enabledCount} />
      </SettingsSection>

      <SettingsSection
        id="cli-paths"
        title={t('prefs.cliPaths')}
        description={t('prefs.cliPathsDesc')}
      >
        <div className={styles.agentList}>
          {cliAgents.map((agent) => {
            const override = cliPaths[agent.id]
            const mismatch = override ? !cliPathMatchesAgent(agent.id, override) : false
            return (
              <div key={agent.id} className={styles.cliPathRow}>
                <span className={styles.agentIcon}>
                  <AgentIcon type={agent.id} size={20} theme={terminalTheme ?? uiTheme} />
                </span>
                <span className={styles.agentCopy}>
                  <strong>{agent.label}</strong>
                  <span
                    className={mismatch ? styles.cliPathWarning : styles.cliPathValue}
                    title={override ?? undefined}
                  >
                    {override ?? t('prefs.cliPathAuto')}
                  </span>
                </span>
                <span className={styles.cliPathActions}>
                  <button type="button" onClick={() => void onPickCliPath(agent.id)}>
                    {t('prefs.cliPathSet')}
                  </button>
                  {override ? (
                    <button type="button" onClick={() => setCliPath(agent.id, null)}>
                      {t('prefs.cliPathReset')}
                    </button>
                  ) : null}
                </span>
              </div>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        id="limit-reset-notify"
        title={t('prefs.limitResetNotify')}
        description={t('prefs.limitResetNotifyDesc')}
      >
        <div className={preferencesModalStyles.segmented}>
          <button
            type="button"
            className={notifyOnLimitReset ? preferencesModalStyles.segmentActive : undefined}
            onClick={() => setPreferences({ notifyOnLimitReset: true })}
          >
            {t('prefs.limitResetNotifyOn')}
          </button>
          <button
            type="button"
            className={!notifyOnLimitReset ? preferencesModalStyles.segmentActive : undefined}
            onClick={() => setPreferences({ notifyOnLimitReset: false })}
          >
            {t('prefs.limitResetNotifyOff')}
          </button>
        </div>
      </SettingsSection>

      <SettingsSection
        id="agent-canvas-permissions"
        title={t('prefs.experimentalPermissions')}
        description={t('prefs.experimentalPermissionsDesc')}
      >
        <div className={preferencesModalStyles.segmented}>
          <button
            type="button"
            className={
              experimentalAgentPermissionMode === 'ask'
                ? preferencesModalStyles.segmentActive
                : undefined
            }
            aria-pressed={experimentalAgentPermissionMode === 'ask'}
            onClick={() => setPreferences({ experimentalAgentPermissionMode: 'ask' })}
          >
            {t('prefs.experimentalPermissionsAsk')}
          </button>
          <button
            type="button"
            className={
              experimentalAgentPermissionMode === 'bypass'
                ? preferencesModalStyles.segmentActive
                : undefined
            }
            aria-pressed={experimentalAgentPermissionMode === 'bypass'}
            onClick={() => setPreferences({ experimentalAgentPermissionMode: 'bypass' })}
          >
            {t('prefs.experimentalPermissionsBypass')}
          </button>
        </div>
        <p className={styles.resourceHint}>
          {experimentalAgentPermissionMode === 'bypass'
            ? t('prefs.experimentalPermissionsBypassHint')
            : t('prefs.experimentalPermissionsAskHint')}
        </p>
      </SettingsSection>

      <SettingsSection
        id="reset-session"
        title={t('prefs.resetSession')}
        description={t('prefs.resetSessionDesc')}
      >
        <button
          type="button"
          className={preferencesModalStyles.secondaryButton}
          onClick={() => void onResetLastSession()}
          disabled={resetting}
        >
          <RotateCcw size={15} />
          {resetting ? t('prefs.resetSessionBusy') : t('prefs.resetSessionButton')}
        </button>
      </SettingsSection>
    </>
  )
}
