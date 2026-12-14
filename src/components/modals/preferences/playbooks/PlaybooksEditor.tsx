import {
  AlertTriangle,
  ChevronsDown,
  Coins,
  Compass,
  Flame,
  Gauge,
  GitBranch,
  LifeBuoy,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  Network,
  PiggyBank,
  Plus,
  Route,
  Scale,
  ShieldCheck,
  Trophy,
  User,
} from 'lucide-react'
import { type MutableRefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { isLightTheme, useAppliedTheme } from '../../../../lib/appearance/themes'
import { type MessageKey, useT } from '../../../../lib/i18n'
import {
  BUDGETS,
  CHECKS,
  ON_BOTH_CRITICAL,
  ROUTES,
  SPENT_STEPS,
  type TaskId,
  TASKS,
} from '../../../../lib/playbooks/catalog'
import { notifyPlaybooksChanged } from '../../../../lib/playbooks/changes'
import { type DocPort, removeEdge, removeNode } from '../../../../lib/playbooks/flowDoc'
import {
  addPlaybook,
  applyDoc,
  buildDocView,
  problemPlaybooks,
  saveLayout,
} from '../../../../lib/playbooks/flowView'
import { buildGraph } from '../../../../lib/playbooks/graph'
import { readLiveUsage } from '../../../../lib/playbooks/liveUsage'
import { formatUsd } from '../../../../lib/playbooks/prices'
import {
  activeOrder,
  applyLiveUsage,
  bothCriticalNow,
  exportData,
  isContentEdited,
  isEdited,
  lowProviders,
  type PlaybooksState,
  providerLabel,
  routedVia,
  syncAppRouting,
  toYaml,
  type Workflow,
  workflowNow,
} from '../../../../lib/playbooks/state'
import { type Invalid, playbooksProblems } from '../../../../lib/playbooks/validate'
import { readScopedStorage, writeScopedStorage } from '../../../../lib/storageNamespace'
import {
  getClaudeUsage,
  orchestratorSavePlaybooks,
  type SkillPlaybooks,
} from '../../../../lib/tauri'
import { getCachedCodexUsage } from '../../../../lib/usage/codexUsageCache'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { useUiStore } from '../../../../stores/uiStore'
import { PlaybooksContext, type PlaybooksGuard } from './context'
import { Select } from './fields'
import { FlowCanvas } from './FlowCanvas'
import { Inspector } from './Inspector'
import { CHECK_KEYS, routingName, taskLabel } from './inspectorLabels'
import { NodeCanvas } from './NodeCanvas'
import playbooksStyles from './Playbooks.module.css'
import styles from './PlaybooksEditor.module.css'
import { ProviderMark } from './ProviderMark'
import { SimplePhasePanel, SimpleSettings } from './SimplePanels'
import { UsageBar } from './UsageBar'

const WORKFLOW_ICONS: Record<string, LucideIcon> = {
  complete: Route,
  direct: User,
  cascade: ChevronsDown,
  'scout-then-build': Compass,
  'plan-big-execute-small': Network,
  'audit-at-scale': ListChecks,
  'parallel-worktrees': GitBranch,
  'plan-execute': ListOrdered,
  'advisor-escalation': LifeBuoy,
  'best-of-n': Trophy,
  'review-gate': ShieldCheck,
  economy: Coins,
  balanced: Scale,
  performance: Gauge,
}

const PROFILE_ICONS: Record<string, LucideIcon> = {
  base: Scale,
  savings: PiggyBank,
  aggressive: Flame,
}

const BUDGET_KEYS: Record<string, MessageKey> = {
  ok: 'playbooks.budget.ok',
  low: 'playbooks.budget.low',
}
const BOTH_KEYS: Record<string, MessageKey> = {
  ask: 'playbooks.both.ask',
  'run-cheapest': 'playbooks.both.runCheapest',
  block: 'playbooks.both.block',
}

const MODE_KEY = 'playbooks.mode'

function savedSimple(): boolean {
  try {
    return readScopedStorage(MODE_KEY) !== 'advanced'
  } catch {
    return true
  }
}

const invalidBook = (invalid: Invalid) => /^playbooks\.([^.]+)/.exec(invalid.path)?.[1] ?? null

function invalidText(t: ReturnType<typeof useT>, invalid: Invalid) {
  return t(`playbooks.invalid.${invalid.code}` as MessageKey, {
    path: invalid.path,
    choices: invalid.choices ?? '',
    max: invalid.max ?? 0,
  })
}

export function PlaybooksEditor({
  file,
  initial,
  onSaved,
  onDiscard,
  guard,
  onOpenOrchestration,
}: {
  file: SkillPlaybooks
  initial: PlaybooksState
  onSaved: (file: SkillPlaybooks) => void
  onDiscard: () => void
  guard?: MutableRefObject<PlaybooksGuard | null>
  onOpenOrchestration?: () => void
}) {
  const t = useT()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const appliedTheme = useAppliedTheme(uiTheme)
  const claudeAccess = useProjectsStore((state) => state.preferences.usageAccess.claude)
  const codexAccess = useProjectsStore((state) => state.preferences.usageAccess.codex)
  const orchestration = useProjectsStore((state) => state.preferences.orchestration)
  const pushToast = useUiStore((state) => state.pushToast)
  const [s] = useState(initial)
  const synced = useRef<typeof orchestration | null>(null)
  if (synced.current !== orchestration) {
    syncAppRouting(s, {
      preset: orchestration.routing.preset,
      roles: orchestration.roles,
      rules: orchestration.routing.rules,
    })
    synced.current = orchestration
  }
  const [, setVersion] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [info, setInfo] = useState(false)
  const [yamlOpen, setYamlOpen] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [simple, setSimpleState] = useState(savedSimple)

  const bump = () => setVersion((value) => value + 1)
  const animate = () => setPulse((value) => value + 1)
  const touch = (global = false) => {
    const current = workflowNow(s)
    if (global) s.globalEdited = true
    else current.edited = true
    if (current.kind === 'playbook') applyDoc(current)
    bump()
  }

  useEffect(() => {
    let live = true
    void readLiveUsage({
      claude: claudeAccess ? getClaudeUsage : undefined,
      codex: codexAccess ? getCachedCodexUsage : undefined,
    }).then((usage) => {
      if (!live) return
      applyLiveUsage(s, usage)
      setVersion((value) => value + 1)
    })
    return () => {
      live = false
    }
  }, [s, claudeAccess, codexAccess])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  if (simple && workflowNow(s).kind !== 'playbook') {
    const first = Object.values(s.workflows).find((w) => w.kind === 'playbook')
    if (first) s.wf = first.id
  }
  const wf = workflowNow(s)
  const docView = wf.kind === 'playbook' && wf.doc ? buildDocView(s, t, wf) : null
  const graph = docView ?? buildGraph(s, t, wf)
  const edited = isEdited(s)
  const broken = problemPlaybooks(s)
  const invalid = broken.length ? [] : playbooksProblems(exportData(s))
  const blocked = broken.length > 0 || invalid.length > 0
  const flagged = new Set([
    ...broken.map((w) => w.key),
    ...invalid.map(invalidBook).filter((key): key is string => key !== null),
  ])
  const problems = wf.kind === 'playbook' ? (wf.problems ?? []) : []
  const playbooks = Object.values(s.workflows).filter((w) => w.kind === 'playbook')
  const routing = Object.values(s.workflows).filter((w) => w.kind === 'routing')
  const title =
    wf.kind === 'playbook'
      ? wf.pb.name
      : t('playbooks.routingName', { name: routingName(t, wf.key) })
  const panelOpen = Boolean(selectedId) || info
  const simplePhase =
    simple && wf.kind === 'playbook' && selectedId
      ? (wf.doc?.nodes.find((n) => n.id === selectedId && n.kind === 'phase')?.phase ?? null)
      : null

  const setSimple = (next: boolean) => {
    setSimpleState(next)
    setInfo(false)
    if (next) setYamlOpen(false)
    try {
      writeScopedStorage(MODE_KEY, next ? 'simple' : 'advanced')
    } catch {
      // Storage can be blocked; the mode still applies until the page closes
    }
  }

  const openWorkflow = (w: Workflow, select: string | null = null) => {
    s.wf = w.id
    setSelectedId(select)
    animate()
    bump()
  }

  const openFlagged = (key: string) => {
    const w = s.workflows[`playbook:${key}`]
    if (!w || w.kind !== 'playbook') return
    openWorkflow(w, w.problems?.[0]?.node ?? null)
    if (!w.problems?.length) setInfo(true)
  }

  const scenario = (apply: () => void) => {
    apply()
    animate()
    bump()
  }

  const removeSelection = () => {
    if (wf.kind !== 'playbook' || !wf.doc || !selectedId) return
    if (selectedId.startsWith('edge:')) {
      const [from, port, to] = selectedId.slice(5).split('|')
      removeEdge(wf.doc, { from, port: port as DocPort, to })
    } else {
      const node = wf.doc.nodes.find((n) => n.id === selectedId)
      if (!node || node.kind === 'start' || node.kind === 'end') return
      removeNode(wf.doc, node.id)
    }
    setSelectedId(null)
    touch()
  }

  const canSave = () => !problemPlaybooks(s).length && !playbooksProblems(exportData(s)).length

  const save = async (): Promise<boolean> => {
    if (!canSave()) return false
    const keepLayout = () =>
      Object.values(s.workflows).forEach((w) => {
        if (w.kind === 'playbook') saveLayout(w)
      })
    if (!isContentEdited(s)) {
      keepLayout()
      s.layoutEdited = false
      bump()
      return true
    }
    setSaving(true)
    try {
      const saved = await orchestratorSavePlaybooks(toYaml(s))
      notifyPlaybooksChanged()
      Object.values(s.workflows).forEach((w) => {
        w.edited = false
      })
      keepLayout()
      s.globalEdited = false
      s.layoutEdited = false
      onSaved(saved)
      bump()
      pushToast({ title: t('playbooks.saved'), body: saved.path })
      return true
    } catch (error) {
      pushToast({ title: t('playbooks.saveFailed'), body: String(error) })
      return false
    } finally {
      setSaving(false)
    }
  }

  const escape = () => {
    setSelectedId(null)
    setInfo(false)
  }

  useLayoutEffect(() => {
    if (!guard) return
    guard.current = { dirty: () => isEdited(s), canSave, save, escape }
  })

  useEffect(() => {
    if (!guard) return
    return () => {
      guard.current = null
    }
  }, [guard])

  const workflowButton = (w: Workflow) => {
    const Icon = WORKFLOW_ICONS[w.key] ?? Route
    const name = w.kind === 'playbook' ? w.pb.name : routingName(t, w.key)
    const count = w.kind === 'playbook' ? w.pb.phases.length : w.rules.length
    return (
      <button
        key={w.id}
        type="button"
        className={styles.wf}
        title={(w.kind === 'playbook' ? w.pb.pickWhen : undefined) ?? name}
        aria-current={w.id === s.wf}
        onClick={() => openWorkflow(w)}
      >
        <span className={styles.ico}>
          <Icon size={14} />
        </span>
        <span className={styles.wfName}>{name}</span>
        {w.kind === 'playbook' && flagged.has(w.key) ? (
          <span className={styles.wfProblem} title={t('playbooks.hasProblems')}>
            <AlertTriangle size={11} aria-label={t('playbooks.hasProblems')} />
          </span>
        ) : null}
        {w.edited ? <span className={styles.editedDot} /> : null}
        <span className={styles.wfCount}>{count}</span>
      </button>
    )
  }

  const allLow = activeOrder(s).every((id) => lowProviders(s).includes(id))
  const profileName = (key: string) => s.profiles[key]?.name ?? key

  return (
    <PlaybooksContext.Provider
      value={{
        s,
        t,
        theme: uiTheme,
        lightTheme: isLightTheme(appliedTheme),
        touch,
        redraw: bump,
        select: setSelectedId,
        selectedId,
        openOrchestration: onOpenOrchestration,
      }}
    >
      <div
        className={`${playbooksStyles.editor} ${simple ? playbooksStyles.editorSimple : ''}`}
        data-playbooks-editor=""
      >
        <header className={styles.toolbar}>
          <span className={styles.crumbLabel}>{t('playbooks.crumb')}</span>
          <span className={styles.crumb}>/</span>
          <span className={styles.crumbCurrent}>{title}</span>
          {edited ? <span className={styles.editedDot} title={t('playbooks.edited')} /> : null}
          <span className={styles.spacer} />
          {simple ? <span className={styles.simpleTip}>{t('playbooks.simple.tip')}</span> : null}
          {simple ? null : (
            <div
              className={styles.profiles}
              role="group"
              aria-label={t('playbooks.profilesPreview')}
            >
              {Object.entries(s.profiles).map(([key, profile]) => {
                const Icon = PROFILE_ICONS[key] ?? Route
                const active = key === s.activeProfile
                return (
                  <button
                    key={key}
                    type="button"
                    title={
                      active
                        ? t('playbooks.profileActiveTitle', { summary: profile.summary ?? '' })
                        : (profile.summary ?? '')
                    }
                    aria-pressed={key === s.profile}
                    onClick={() => {
                      if (key === s.profile) return
                      s.profile = key
                      animate()
                      bump()
                    }}
                  >
                    <Icon size={13} />
                    {profileName(key).toLowerCase()}
                    {active ? <span className={styles.activeMark} aria-hidden /> : null}
                  </button>
                )
              })}
            </div>
          )}
          {simple ? null : (
            <UsageBar
              onChange={() => {
                animate()
                bump()
              }}
            />
          )}
          {simple ? null : (
            <button
              type="button"
              className={styles.toolbarButton}
              aria-pressed={info && !selectedId}
              onClick={() => {
                setInfo(!(info && !selectedId))
                setSelectedId(null)
              }}
            >
              {t('playbooks.details')}
            </button>
          )}
          <div
            className={playbooksStyles.modeSeg}
            role="radiogroup"
            aria-label={t('playbooks.mode.label')}
          >
            <button
              type="button"
              role="radio"
              aria-checked={simple}
              onClick={() => setSimple(true)}
            >
              {t('playbooks.mode.simple')}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!simple}
              onClick={() => setSimple(false)}
            >
              {t('playbooks.mode.advanced')}
            </button>
          </div>
        </header>

        <nav className={styles.sidebar} aria-label={t('playbooks.sidebarTitle')}>
          <div className={styles.sideHeader}>
            <span className={playbooksStyles.sideLabel}>{t('playbooks.sidebarTitle')}</span>
            <span className={styles.count}>{playbooks.length + routing.length}</span>
          </div>
          <div className={styles.sideList}>
            <div className={styles.group}>
              <div className={styles.groupTitle}>
                <span className={styles.groupDot} data-tone="on" />
                {t('playbooks.groupStrategies')}
                {simple ? null : (
                  <button
                    type="button"
                    className={styles.groupAdd}
                    aria-label={t('playbooks.newPlaybook')}
                    title={t('playbooks.newPlaybook')}
                    onClick={() => {
                      const added = addPlaybook(s, t('playbooks.newPlaybookName'))
                      s.wf = added.id
                      setSelectedId(null)
                      setInfo(true)
                      animate()
                      bump()
                    }}
                  >
                    <Plus size={12} />
                  </button>
                )}
              </div>
              {playbooks.map(workflowButton)}
            </div>
            {simple ? null : (
              <>
                <div className={styles.group}>
                  <div className={styles.groupTitle}>
                    <span className={styles.groupDot} data-tone="accent" />
                    {t('playbooks.groupRouting')}
                  </div>
                  {routing.map(workflowButton)}
                </div>
                <div className={styles.group}>
                  <div className={styles.groupTitle}>
                    <span className={styles.groupDot} data-tone="muted" />
                    {t('playbooks.groupProviders')}
                    <span className={styles.groupNote}>{profileName(s.profile)}</span>
                  </div>
                  {activeOrder(s).map((id, i) => {
                    const via = routedVia(s, id)
                    return (
                      <button
                        key={id}
                        type="button"
                        className={styles.wf}
                        aria-current={selectedId === `provider:${id}`}
                        onClick={() => setSelectedId(`provider:${id}`)}
                      >
                        <span className={styles.ico}>
                          <ProviderMark id={id} size={13} />
                        </span>
                        <span className={styles.wfName}>{providerLabel(s, id)}</span>
                        {via ? (
                          <span
                            className={styles.via}
                            title={t('playbooks.throughRoute', {
                              route: ROUTES[via]?.label ?? via,
                            })}
                          >
                            <ProviderMark id={via} size={11} />
                          </span>
                        ) : null}
                        <span className={styles.wfCount}>{i + 1}</span>
                      </button>
                    )
                  })}
                  {Object.entries(s.routes).map(([rid, route]) => (
                    <button
                      key={rid}
                      type="button"
                      className={styles.wf}
                      aria-current={selectedId === `route:${rid}`}
                      onClick={() => setSelectedId(`route:${rid}`)}
                    >
                      <span className={styles.ico}>
                        <ProviderMark id={rid} size={13} />
                      </span>
                      <span className={styles.wfName}>{ROUTES[rid]?.label ?? rid}</span>
                      <span className={styles.wfCount}>
                        {route.running ? t('playbooks.on') : t('playbooks.off')}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className={styles.sideFooter}>
            {simple ? null : (
              <>
                <div className={styles.footerRow}>
                  <span className={styles.footerLabel}>{t('playbooks.fileLabel')}</span>
                  <button
                    type="button"
                    className={styles.toolbarButton}
                    aria-pressed={yamlOpen}
                    onClick={() => setYamlOpen(!yamlOpen)}
                  >
                    alethe-playbooks.yaml
                  </button>
                </div>
                <p className={styles.fileNote} title={file.path}>
                  {file.custom ? t('playbooks.sourceCustom') : t('playbooks.sourceBundled')}
                </p>
              </>
            )}
            <div className={playbooksStyles.saveRow}>
              <button
                type="button"
                className={`${playbooksStyles.button} ${playbooksStyles.primary}`}
                disabled={!edited || saving || blocked}
                title={blocked ? t('playbooks.saveBlocked') : undefined}
                onClick={() => void save()}
              >
                {saving ? t('playbooks.saving') : t('playbooks.save')}
              </button>
              <button
                type="button"
                className={playbooksStyles.button}
                disabled={!edited || saving}
                onClick={onDiscard}
              >
                {t('playbooks.discard')}
              </button>
            </div>
            {broken.length ? (
              <div className={styles.saveProblems} role="status">
                <span>{t('playbooks.problemsIn')}</span>
                {broken.map((w) => (
                  <button key={w.id} type="button" onClick={() => openFlagged(w.key)}>
                    {w.pb.name}
                  </button>
                ))}
              </div>
            ) : null}
            {invalid.length ? (
              <div className={styles.saveProblems} role="status">
                <span>{t('playbooks.invalidTitle', { count: invalid.length })}</span>
                {invalid.slice(0, 4).map((item, i) => {
                  const key = invalidBook(item)
                  return (
                    <button
                      key={`${item.path}:${item.code}:${i}`}
                      type="button"
                      disabled={!key || !s.workflows[`playbook:${key}`]}
                      onClick={() => key && openFlagged(key)}
                    >
                      {invalidText(t, item)}
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        </nav>

        <section className={styles.stage}>
          {wf.kind === 'playbook' && docView ? (
            <NodeCanvas
              key={wf.id}
              wf={wf}
              view={docView}
              pulse={pulse}
              reserved={yamlOpen}
              simple={simple}
              onStructure={() => touch()}
            />
          ) : (
            <FlowCanvas
              graph={graph}
              fitKey={s.wf}
              pulse={pulse}
              reserved={yamlOpen}
              onMove={(id, position) => {
                wf.positions[id] = position
                bump()
              }}
            />
          )}
          {problems.length ? (
            <button
              type="button"
              className={styles.problemBanner}
              onClick={() => setSelectedId(problems[0].node)}
            >
              {t('playbooks.problemBanner', { count: problems.length })}
            </button>
          ) : null}
          {simple ? null : (
            <div className={playbooksStyles.scenarioBar}>
              <label className={styles.scenarioItem}>
                <span>{t('playbooks.scenarioTask')}</span>
                <Select
                  className={playbooksStyles.scenarioSelect}
                  value={s.task}
                  ariaLabel={t('playbooks.scenarioTask')}
                  options={(Object.keys(TASKS) as TaskId[]).map((task) => ({
                    value: task,
                    label: taskLabel(t, task),
                  }))}
                  onChange={(value) =>
                    scenario(() => {
                      s.task = value as TaskId
                    })
                  }
                />
              </label>
              <span className={styles.divider} />
              <label className={styles.scenarioItem}>
                <span>{t('playbooks.scenarioChecks')}</span>
                <Select
                  className={playbooksStyles.scenarioSelect}
                  value={s.checks}
                  ariaLabel={t('playbooks.scenarioChecks')}
                  options={CHECKS.map((check) => ({ value: check, label: t(CHECK_KEYS[check]) }))}
                  onChange={(value) =>
                    scenario(() => {
                      s.checks = value as PlaybooksState['checks']
                    })
                  }
                />
              </label>
              <span className={styles.divider} />
              <label className={styles.scenarioItem}>
                <span>{t('playbooks.scenarioBudget')}</span>
                <Select
                  className={playbooksStyles.scenarioSelect}
                  value={s.budget}
                  ariaLabel={t('playbooks.scenarioBudget')}
                  options={BUDGETS.map((budget) => ({
                    value: budget,
                    label: t(BUDGET_KEYS[budget]),
                  }))}
                  onChange={(value) =>
                    scenario(() => {
                      s.budget = value as PlaybooksState['budget']
                    })
                  }
                />
              </label>
              <span className={styles.divider} />
              <label className={styles.scenarioItem}>
                <span>{t('playbooks.scenarioSpent')}</span>
                <Select
                  className={playbooksStyles.scenarioSelect}
                  value={String(s.spent)}
                  ariaLabel={t('playbooks.scenarioSpent')}
                  options={SPENT_STEPS.map((amount) => ({
                    value: String(amount),
                    label: formatUsd(amount),
                  }))}
                  onChange={(value) =>
                    scenario(() => {
                      s.spent = Number(value)
                    })
                  }
                />
              </label>
              {allLow ? (
                <>
                  <span className={styles.divider} />
                  <label className={styles.scenarioItem}>
                    <span>{t('playbooks.scenarioAllLow')}</span>
                    <Select
                      className={playbooksStyles.scenarioSelect}
                      value={bothCriticalNow(s)}
                      ariaLabel={t('playbooks.scenarioAllLow')}
                      options={ON_BOTH_CRITICAL.map((value) => ({
                        value,
                        label: t(BOTH_KEYS[value]),
                      }))}
                      onChange={(value) =>
                        scenario(() => {
                          s.simBothCritical = value
                        })
                      }
                    />
                  </label>
                </>
              ) : null}
            </div>
          )}
          {yamlOpen ? (
            <div className={styles.drawer}>
              <header>
                <b>alethe-playbooks.yaml</b>
                <span>{t('playbooks.drawerHint')}</span>
                <span className={styles.spacer} />
                <button
                  type="button"
                  className={playbooksStyles.button}
                  onClick={() => {
                    void navigator.clipboard?.writeText(toYaml(s)).then(() => setCopied(true))
                  }}
                >
                  {copied ? t('playbooks.copied') : t('playbooks.copy')}
                </button>
              </header>
              <pre>{toYaml(s)}</pre>
            </div>
          ) : null}
          {panelOpen && !(simple && (simplePhase || !selectedId)) ? (
            <Inspector
              graph={graph}
              onDelete={removeSelection}
              onClose={() => {
                setSelectedId(null)
                setInfo(false)
              }}
            />
          ) : null}
        </section>
        {simple && simplePhase ? (
          <SimplePhasePanel
            key={selectedId ?? ''}
            phase={simplePhase}
            onClose={() => setSelectedId(null)}
            onAdvanced={() => setSimple(false)}
          />
        ) : simple ? (
          <SimpleSettings />
        ) : null}
      </div>
    </PlaybooksContext.Provider>
  )
}
