import { Bot, FolderSearch, GitBranch, GitMerge, Palette, Plug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { confirmAction, pickDirectory } from '../../../lib/platform/dialog'
import {
  cloneGithubRepo,
  detectProjectStack,
  gitListBranches,
  startGsdWatcher,
  stopGsdWatcher,
  type WorktreeInfo,
  worktreeList,
  worktreeProvision,
  worktreeRemove,
} from '../../../lib/tauri'
import { type AgentType, GROUP_COLORS, type Project } from '../../../lib/types'
import { useMergeStore } from '../../../stores/mergeStore'
import { getProjectRepoRoot, useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { OfficialSkillsForProject } from '../../OfficialSkills'
import { ToolingManifestPanel } from '../../ToolingManifestPanel'
import { Banner, BannerButton } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { FieldHint } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { ColorPalettePopover } from './ColorPalettePopover'
import { EditProjectAgentSettings } from './EditProjectAgentSettings'
import { EditProjectFocusTab } from './EditProjectFocusTab'
import { EditProjectMergeTab } from './EditProjectMergeTab'
import styles from './EditProjectModal.module.css'
import { EditProjectWorktreesTab } from './EditProjectWorktreesTab'
import { LocalOverrideToggle } from './LocalOverrideToggle'

export function EditProjectModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'editProject')
  const context = useUiStore((s) => s.modalContext) as { projectId?: string } | null
  const closeModal = useUiStore((s) => s.closeModal)
  const pushToast = useUiStore((s) => s.pushToast)

  const renameProject = useProjectsStore((s) => s.renameProject)
  const setProjectColor = useProjectsStore((s) => s.setProjectColor)
  const setProjectIconUrl = useProjectsStore((s) => s.setProjectIconUrl)
  const setWorktreeMode = useProjectsStore((s) => s.setWorktreeMode)
  const setValidationCommands = useProjectsStore((s) => s.setValidationCommands)
  const setHealthCheckCommand = useProjectsStore((s) => s.setHealthCheckCommand)
  const setHealthCheckPath = useProjectsStore((s) => s.setHealthCheckPath)
  const setGsdWatcherEnabled = useProjectsStore((s) => s.setGsdWatcherEnabled)
  const setConflictAgentProvider = useProjectsStore((s) => s.setConflictAgentProvider)
  const setConflictAgentModel = useProjectsStore((s) => s.setConflictAgentModel)
  const setGraphifyEnabled = useProjectsStore((s) => s.setGraphifyEnabled)
  const setAutoWorktree = useProjectsStore((s) => s.setAutoWorktree)
  const cleanupOrphanWorktrees = useProjectsStore((s) => s.cleanupOrphanWorktrees)
  const isCleaningOrphans = useProjectsStore((s) => s.isCleaningOrphans)
  const merge = useMergeStore()

  const project = useProjectsStore((s) =>
    context?.projectId ? (s.projects.find((p) => p.id === context.projectId) ?? null) : null,
  )

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(GROUP_COLORS[0])
  const [isColorPopoverOpen, setIsColorPopoverOpen] = useState(false)
  const [iconUrl, setIconUrl] = useState('')
  const [worktreeMode, setWorktreeModeState] = useState<'gitWorktree' | 'localCopy'>('gitWorktree')
  const [validationCommandsStr, setValidationCommandsStr] = useState('')
  const [healthCheckCommand, setHealthCheckCommandState] = useState('')
  const [healthCheckPath, setHealthCheckPathState] = useState('')
  const [gsdWatcherEnabled, setGsdWatcherEnabledState] = useState(false)
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([])
  const [loadingWorktrees, setLoadingWorktrees] = useState(false)
  const [conflictProvider, setConflictProviderState] = useState<AgentType>('claude')
  const [conflictModel, setConflictModelState] = useState('')
  const [graphifyEnabled, setGraphifyEnabledState] = useState(false)
  const [autoWorktree, setAutoWorktreeState] = useState(false)
  const [mergePostAction, setMergePostActionState] = useState<
    'relocateToNewBranch' | 'relocateKeepSession' | 'closeTerminal'
  >('relocateToNewBranch')
  const [branches, setBranches] = useState<string[]>([])
  const [mergeSource, setMergeSource] = useState('')
  const [mergeTarget, setMergeTarget] = useState('')
  const [newAgentName, setNewAgentName] = useState('')
  const [creatingAgent, setCreatingAgent] = useState(false)
  const [activeTab, setActiveTab] = useState<
    'focus' | 'agents' | 'tooling' | 'worktrees' | 'merge'
  >('focus')
  const setProjectToolingManifest = useProjectsStore((s) => s.setProjectToolingManifest)
  const relocateProject = useProjectsStore((s) => s.relocateProject)
  const [relocating, setRelocating] = useState(false)
  const [relocateError, setRelocateError] = useState<string | null>(null)

  const loadWorktrees = async (repoPath: string) => {
    setLoadingWorktrees(true)
    try {
      const list = await worktreeList(repoPath)
      setWorktrees(list)
    } catch (err) {
      console.error('Could not list worktrees:', err)
    } finally {
      setLoadingWorktrees(false)
    }
  }

  const seedAgentFields = (source: Project) => {
    setWorktreeModeState(source.worktreeMode ?? 'gitWorktree')
    setValidationCommandsStr((source.validationCommands ?? []).join('\n'))
    setHealthCheckCommandState(source.healthCheckCommand ?? '')
    setHealthCheckPathState(source.healthCheckPath ?? '')
    setGsdWatcherEnabledState(source.gsdWatcherEnabled ?? false)
    setConflictProviderState(source.conflictAgentProvider ?? 'claude')
    setConflictModelState(source.conflictAgentModel ?? '')
    setGraphifyEnabledState(source.graphifyEnabled ?? false)
    setAutoWorktreeState(source.autoWorktree ?? false)
  }

  const seededForRef = useRef<string | null>(null)
  useEffect(() => {
    if (!open || !project) {
      seededForRef.current = null
      return
    }
    if (seededForRef.current === project.id) return
    seededForRef.current = project.id

    setName(project.name)
    setColor(project.color || GROUP_COLORS[0])
    setIconUrl(project.iconUrl ?? '')
    seedAgentFields(project)
    setActiveTab('focus')
    setIsColorPopoverOpen(false)

    const repoPath = project.terminals[0]?.cwd
    if (repoPath) {
      void loadWorktrees(repoPath)
      gitListBranches(repoPath)
        .then((list) => {
          setBranches(list)
          // Defaults sensatos: target = branch "principal" se existir.
          const main = list.find((b) => b === 'main' || b === 'master') ?? list[0] ?? ''
          setMergeTarget((prev) => prev || main)
          setMergeSource((prev) => prev || (list.find((b) => b !== main) ?? ''))
        })
        .catch(() => setBranches([]))

      // Suggests ready-made validation commands when the field is empty —
      // without this, `validationCommands` stays empty forever (nobody fills
      // it in by hand) and the verification gate never actually runs
      // anything. Only pre-fills, never overwrites what the user already
      // typed; the `openedProjectId` guard avoids applying the suggestion
      // after the modal has already closed or reopened on another project
      // while the promise was running.
      if ((project.validationCommands ?? []).length === 0) {
        const openedProjectId = project.id
        detectProjectStack(repoPath)
          .then((detection) => {
            if (
              seededForRef.current !== openedProjectId ||
              detection.suggestedCommands.length === 0
            ) {
              return
            }
            setValidationCommandsStr((prev) =>
              prev.trim() ? prev : detection.suggestedCommands.join('\n'),
            )
          })
          .catch(() => {})
      }
    } else {
      setWorktrees([])
    }
  }, [open, project])

  if (!project) return null

  const handleRemoveWorktree = async (agentId: string) => {
    const repoPath = project.terminals[0]?.cwd
    if (!repoPath) return
    if (!(await confirmAction(t('multiAgent.removeEnvConfirm', { agentId })))) return
    try {
      await worktreeRemove(repoPath, agentId, true)
      void loadWorktrees(repoPath)
    } catch (err) {
      console.error('Could not delete the worktree:', err)
      pushToast({ title: t('multiAgent.removeEnvFailed'), body: String(err) })
    }
  }

  const handleCreateAgentEnv = async () => {
    const repoPath = project?.terminals[0]?.cwd
    const name = newAgentName.trim().replace(/[^A-Za-z0-9_-]/g, '-')
    if (!project || !repoPath || !name) return
    setCreatingAgent(true)
    try {
      const info = await worktreeProvision(repoPath, name, project.worktreeMode ?? 'gitWorktree')
      useProjectsStore.getState().createTerminal(project.id, {
        name,
        cwd: info.path,
        firstTab: { type: project.conflictAgentProvider ?? 'claude', cwd: info.path },
      })
      setNewAgentName('')
      void loadWorktrees(repoPath)
    } catch (err) {
      console.error('Could not create the agent environment:', err)
      pushToast({ title: t('multiAgent.createEnvFailed'), body: String(err) })
    } finally {
      setCreatingAgent(false)
    }
  }

  const handleCleanupOrphans = async () => {
    const summary = await cleanupOrphanWorktrees(project.id)
    pushToast({
      title: t('multiAgent.orphanCleanupTitle'),
      body: t('multiAgent.orphanCleanupSummary', {
        cleaned: summary.cleaned,
        partial: summary.partial,
        waiting: summary.awaitingUnlock,
        failed: summary.failed,
      }),
    })
    const repoPath = project.terminals[0]?.cwd
    if (repoPath) void loadWorktrees(repoPath)
  }

  const submit = () => {
    const trimmed = name.trim()
    if (trimmed && trimmed !== project.name) renameProject(project.id, trimmed)
    if (color !== project.color) setProjectColor(project.id, color)
    const trimmedUrl = iconUrl.trim()
    const newIconUrl = trimmedUrl || undefined
    if (newIconUrl !== project.iconUrl) setProjectIconUrl(project.id, newIconUrl)

    // Save multi-agent settings.
    if (worktreeMode !== project.worktreeMode) {
      setWorktreeMode(project.id, worktreeMode)
    }

    const cmds = validationCommandsStr
      .split('\n')
      .map((c) => c.trim())
      .filter(Boolean)
    const originalCmds = project.validationCommands ?? []
    if (JSON.stringify(cmds) !== JSON.stringify(originalCmds)) {
      setValidationCommands(project.id, cmds)
    }

    const trimmedHealthCommand = healthCheckCommand.trim()
    if (trimmedHealthCommand !== (project.healthCheckCommand ?? '')) {
      setHealthCheckCommand(project.id, trimmedHealthCommand)
    }
    const trimmedHealthPath = healthCheckPath.trim()
    if (trimmedHealthPath !== (project.healthCheckPath ?? '')) {
      setHealthCheckPath(project.id, trimmedHealthPath)
    }

    if (conflictProvider !== (project.conflictAgentProvider ?? 'claude')) {
      setConflictAgentProvider(project.id, conflictProvider)
    }

    if (conflictModel !== (project.conflictAgentModel ?? '')) {
      setConflictAgentModel(project.id, conflictModel)
    }

    if (graphifyEnabled !== (project.graphifyEnabled ?? false)) {
      setGraphifyEnabled(project.id, graphifyEnabled)
    }

    if (autoWorktree !== (project.autoWorktree ?? false)) {
      setAutoWorktree(project.id, autoWorktree)
    }

    if (gsdWatcherEnabled !== project.gsdWatcherEnabled) {
      setGsdWatcherEnabled(project.id, gsdWatcherEnabled)
      const repoPath = project.terminals[0]?.cwd
      if (repoPath) {
        if (gsdWatcherEnabled) {
          startGsdWatcher(project.id, repoPath).catch(console.error)
        } else {
          stopGsdWatcher(project.id, repoPath).catch(console.error)
        }
      }
    }

    closeModal()
  }

  const previewIcon = iconUrl.trim()
  const toolingRepo = project.defaultCwd?.trim() || getProjectRepoRoot(project)

  const locateFolder = async () => {
    const picked = await pickDirectory({ defaultPath: project.pendingRelocation?.originalPath })
    if (!picked) return
    setRelocateError(null)
    relocateProject(project.id, picked)
  }

  const cloneHere = async () => {
    if (!project.githubUrl) return
    const parent = await pickDirectory()
    if (!parent) return
    setRelocating(true)
    setRelocateError(null)
    try {
      relocateProject(project.id, await cloneGithubRepo(project.githubUrl, parent))
    } catch (err) {
      setRelocateError(t('projectSync.cloneError', { error: String(err) }))
    } finally {
      setRelocating(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('crud.editProjectTitle')}
      width={760}
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('crud.cancel')}
          </Button>
          <Button variant="primary" type="button" disabled={!name.trim()} onClick={submit}>
            {t('crud.save')}
          </Button>
        </>
      }
    >
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label={t('crud.editProjectSections')}>
          {(
            [
              ['focus', t('crud.editProjectFocus'), Palette],
              ['agents', t('crud.editProjectAgents'), Bot],
              ['tooling', t('tooling.projectTab'), Plug],
              ['worktrees', t('crud.editProjectWorktrees'), GitBranch],
              ['merge', t('crud.editProjectMerge'), GitMerge],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={`${styles.navItem} ${activeTab === id ? styles.navItemActive : ''}`}
              onClick={() => setActiveTab(id)}
              aria-current={activeTab === id ? 'page' : undefined}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className={styles.panel}>
          {project.pendingRelocation ? (
            <Banner
              icon={<FolderSearch size={16} />}
              title={t('projectSync.relocateTitle')}
              actions={
                <>
                  <BannerButton
                    type="button"
                    disabled={relocating}
                    onClick={() => void locateFolder()}
                  >
                    {t('projectSync.locate')}
                  </BannerButton>
                  {project.githubUrl ? (
                    <BannerButton
                      type="button"
                      disabled={relocating}
                      onClick={() => void cloneHere()}
                    >
                      {relocating ? t('projectSync.cloning') : t('projectSync.clone')}
                    </BannerButton>
                  ) : null}
                </>
              }
            >
              {relocateError ??
                t('projectSync.relocateBody', {
                  path: project.pendingRelocation.originalPath,
                })}
            </Banner>
          ) : null}
          {activeTab === 'focus' ? (
            <EditProjectFocusTab
              t={t}
              name={name}
              setName={setName}
              submit={submit}
              color={color}
              setColor={setColor}
              setIsColorPopoverOpen={setIsColorPopoverOpen}
              iconUrl={iconUrl}
              setIconUrl={setIconUrl}
              previewIcon={previewIcon}
            />
          ) : null}

          {activeTab === 'agents' ? (
            <div>
              <LocalOverrideToggle
                project={project}
                group="agents"
                onAdopted={() => {
                  const fresh = useProjectsStore
                    .getState()
                    .projects.find((p) => p.id === project.id)
                  if (fresh) seedAgentFields(fresh)
                }}
              />
              <EditProjectAgentSettings
                projectId={project.id}
                cwd={project.terminals[0]?.cwd ?? project.defaultCwd ?? ''}
                worktreeMode={worktreeMode}
                onWorktreeModeChange={setWorktreeModeState}
                validationCommandsStr={validationCommandsStr}
                onValidationCommandsChange={setValidationCommandsStr}
                healthCheckCommand={healthCheckCommand}
                onHealthCheckCommandChange={setHealthCheckCommandState}
                healthCheckPath={healthCheckPath}
                onHealthCheckPathChange={setHealthCheckPathState}
                conflictProvider={conflictProvider}
                onConflictProviderChange={setConflictProviderState}
                conflictModel={conflictModel}
                onConflictModelChange={setConflictModelState}
                autoWorktree={autoWorktree}
                onAutoWorktreeChange={setAutoWorktreeState}
                graphifyEnabled={graphifyEnabled}
                onGraphifyEnabledChange={setGraphifyEnabledState}
                gsdWatcherEnabled={gsdWatcherEnabled}
                onGsdWatcherEnabledChange={setGsdWatcherEnabledState}
              />
            </div>
          ) : null}

          {activeTab === 'tooling' ? (
            <div>
              <div className={styles.sectionIntro}>
                <h3>{t('tooling.projectTitle')}</h3>
                <p>{t('tooling.projectDescription')}</p>
              </div>
              <LocalOverrideToggle project={project} group="tooling" />
              {toolingRepo && !project.pendingRelocation ? (
                <>
                  <ToolingManifestPanel
                    scope="project"
                    repo={toolingRepo}
                    manifest={project.toolingManifest}
                    onChange={(manifest) => setProjectToolingManifest(project.id, manifest)}
                  />
                  <OfficialSkillsForProject projectPath={toolingRepo} />
                </>
              ) : (
                <FieldHint as="p">{t('tooling.projectNeedsFolder')}</FieldHint>
              )}
            </div>
          ) : null}

          {activeTab === 'worktrees' ? (
            <EditProjectWorktreesTab
              t={t}
              project={project}
              loadingWorktrees={loadingWorktrees}
              worktrees={worktrees}
              handleRemoveWorktree={handleRemoveWorktree}
              handleCleanupOrphans={handleCleanupOrphans}
              isCleaningOrphans={isCleaningOrphans}
              newAgentName={newAgentName}
              setNewAgentName={setNewAgentName}
              creatingAgent={creatingAgent}
              handleCreateAgentEnv={handleCreateAgentEnv}
            />
          ) : null}

          {activeTab === 'merge' ? (
            <EditProjectMergeTab
              t={t}
              project={project}
              merge={merge}
              branches={branches}
              mergeSource={mergeSource}
              setMergeSource={setMergeSource}
              mergeTarget={mergeTarget}
              setMergeTarget={setMergeTarget}
              mergePostAction={mergePostAction}
              setMergePostActionState={setMergePostActionState}
            />
          ) : null}
        </div>
      </div>

      <ColorPalettePopover
        open={isColorPopoverOpen}
        onClose={() => setIsColorPopoverOpen(false)}
        onSelectColor={(selected) => setColor(selected)}
        selectedColor={color}
      />
    </Modal>
  )
}
