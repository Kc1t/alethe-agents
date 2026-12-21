import { Folder, GitBranch, Network, Palette, Terminal } from 'lucide-react'
import { useEffect, useState } from 'react'

import { AGENT_SANDBOX_ENABLED } from '../../../lib/featureFlags'
import { useT } from '../../../lib/i18n'
import { pickDirectory } from '../../../lib/platform/dialog'
import { wslTargetFor } from '../../../lib/platform/wsl'
import { cloneGithubRepo, readProjectMarker } from '../../../lib/tauri'
import { GROUP_COLORS, type Project } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Dropdown } from '../../ui/Dropdown'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { FieldRow } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { inputClassName } from '../../ui/Input/inputClassName'
import { Modal } from '../../ui/Modal'
import { OptionCard, OptionCardIndicator, OptionCardText } from '../../ui/OptionCard'
import { Switch } from '../preferences/orchestration/rowControls'
import { ImageInput } from '../shared/ImageInput'
import { WslHint } from '../shared/WslHint'
import { WslPathPicker } from '../shared/WslPathPicker'
import { ColorPalettePopover } from './ColorPalettePopover'
import styles from './NewProjectModal.module.css'

export function NewProjectModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'newProject')
  const context = useUiStore((s) => s.modalContext) as {
    groupId?: string | null
    defaultCwd?: string
    /** False when the caller only organizes projects, e.g. "new project" inside a group. */
    openTerminal?: boolean
  } | null
  const closeModal = useUiStore((s) => s.closeModal)
  const createProject = useProjectsStore((s) => s.createProject)
  const setActiveProject = useProjectsStore((s) => s.setActiveProject)
  const openModal = useUiStore((s) => s.openModal_)
  const setActiveView = useUiStore((s) => s.setActiveView)
  const pushToast = useUiStore((s) => s.pushToast)
  const groups = useProjectsStore((s) => s.groups)

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(GROUP_COLORS[0])
  const [iconUrl, setIconUrl] = useState('')
  const [defaultCwd, setDefaultCwd] = useState('')
  const [githubUrl, setGithubUrl] = useState('')
  const [mode, setMode] = useState<'standard' | 'agentSandbox'>('standard')
  const [groupId, setGroupId] = useState<string | null>(context?.groupId ?? null)
  const [isColorPopoverOpen, setIsColorPopoverOpen] = useState(false)
  const [detectedConfig, setDetectedConfig] = useState<Project | null>(null)
  const wslEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.wsl)
  const wslTarget = wslTargetFor(defaultCwd, wslEnabled)

  const offerTerminal = context?.openTerminal !== false
  const [withTerminal, setWithTerminal] = useState(offerTerminal)

  useEffect(() => {
    if (open && context?.defaultCwd) setDefaultCwd(context.defaultCwd)
  }, [open, context?.defaultCwd])

  // The modal stays mounted, so the group each caller asks for is applied on every open.
  useEffect(() => {
    if (!open) return
    setGroupId(context?.groupId ?? null)
    setWithTerminal(offerTerminal)
  }, [open, context?.groupId, offerTerminal])

  const reset = () => {
    setName('')
    setColor(GROUP_COLORS[0])
    setIconUrl('')
    setDefaultCwd('')
    setGithubUrl('')
    setMode('standard')
    setGroupId(context?.groupId ?? null)
    setIsColorPopoverOpen(false)
    setDetectedConfig(null)
  }

  const checkForDetectedConfig = async (directory: string) => {
    setDetectedConfig(null)
    try {
      const raw = await readProjectMarker(directory)
      if (!raw) return
      const parsed = JSON.parse(raw) as Partial<Project>
      if (parsed && typeof parsed.name === 'string' && Array.isArray(parsed.terminals)) {
        setDetectedConfig(parsed as Project)
      }
    } catch {
      /* marker missing/corrupted — falls back to the normal creation flow */
    }
  }

  const browse = async () => {
    const directory = await pickDirectory({ defaultPath: defaultCwd || undefined })
    if (!directory) return
    setDefaultCwd(directory)
    void checkForDetectedConfig(directory)
  }

  const pickDistroPath = (path: string) => {
    setDefaultCwd(path)
    void checkForDetectedConfig(path)
  }

  const restoreDetected = () => {
    if (!detectedConfig) return
    const project = useProjectsStore.getState().importProjectFromFile(detectedConfig, groupId)
    setActiveProject(project.id)
    closeModal()
    reset()
  }

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    if (mode === 'agentSandbox' && !defaultCwd.trim()) return
    const trimmedGithub = mode === 'agentSandbox' ? '' : githubUrl.trim()
    const project = createProject({
      name: trimmed,
      mode,
      color,
      iconUrl: iconUrl.trim() || undefined,
      groupId,
      // Cloning dictates the project's folder — ignores the manually chosen path.
      defaultCwd: trimmedGithub ? undefined : defaultCwd.trim() || undefined,
      githubUrl: trimmedGithub || undefined,
      firstBootPending: Boolean(trimmedGithub),
    })
    reset()
    setActiveProject(project.id)

    if (trimmedGithub) {
      closeModal()
      pushToast({
        title: t('crud.cloningRepoTitle'),
        body: t('crud.cloningRepoBody', { url: trimmedGithub }),
        agent: 'claude',
      })
      try {
        // The chosen folder (if any) becomes the clone's parent; an empty
        // string lets the backend resolve the default. The folder name comes
        // from the repo URL.
        await cloneGithubRepo(trimmedGithub, defaultCwd.trim())
        pushToast({
          title: t('crud.repoClonedTitle'),
          body: t('crud.repoClonedBody'),
          agent: 'claude',
        })
      } catch (err) {
        console.error('[NewProjectModal] failed cloning GitHub repo:', err)
        pushToast({
          title: t('crud.cloneErrorTitle'),
          body: String(err),
          agent: 'claude',
        })
      }
      return
    }

    if (mode === 'agentSandbox') {
      setActiveView('agentSandbox')
      closeModal()
      return
    }

    if (!withTerminal) {
      closeModal()
      return
    }
    openModal('newTerminal', { projectId: project.id })
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        closeModal()
      }}
      title={t('crud.newProjectTitle')}
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('crud.cancel')}
          </Button>
          <Button
            variant="primary"
            type="button"
            disabled={!name.trim() || (mode === 'agentSandbox' && !defaultCwd.trim())}
            onClick={() => void submit()}
          >
            {mode === 'agentSandbox' ? t('crud.createAgentSandboxProject') : t('crud.create')}
          </Button>
        </>
      }
    >
      <Field>
        <FieldLabel>{t('crud.nameLabel')}</FieldLabel>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
          placeholder={t('crud.projectNamePlaceholder')}
        />
      </Field>

      {AGENT_SANDBOX_ENABLED ? (
        <Field>
          <FieldLabel>{t('crud.projectModeLabel')}</FieldLabel>
          <div
            className={styles.modeChoices}
            role="radiogroup"
            aria-label={t('crud.projectModeLabel')}
          >
            <OptionCard
              type="button"
              role="radio"
              aria-checked={mode === 'standard'}
              selected={mode === 'standard'}
              onClick={() => setMode('standard')}
            >
              <Terminal size={16} aria-hidden="true" />
              <OptionCardText>
                <strong>{t('crud.projectModeStandard')}</strong>
                <small>{t('crud.projectModeStandardHint')}</small>
              </OptionCardText>
              <OptionCardIndicator />
            </OptionCard>
            <OptionCard
              type="button"
              role="radio"
              aria-checked={mode === 'agentSandbox'}
              selected={mode === 'agentSandbox'}
              onClick={() => setMode('agentSandbox')}
            >
              <Network size={16} aria-hidden="true" />
              <OptionCardText>
                <strong>{t('crud.projectModeSandbox')}</strong>
                <small>{t('crud.projectModeSandboxHint')}</small>
              </OptionCardText>
              <OptionCardIndicator />
            </OptionCard>
          </div>
          <FieldHint>{t('crud.projectModeSelectionHint')}</FieldHint>
        </Field>
      ) : null}

      {groups.length > 0 ? (
        <Field>
          <FieldLabel>{t('crud.groupLabel')}</FieldLabel>
          <Dropdown
            className={inputClassName}
            value={groupId ?? ''}
            onChange={(value) => setGroupId(value || null)}
            ariaLabel={t('crud.groupLabel')}
            options={[
              { value: '', label: t('crud.noGroup') },
              ...groups.map((g) => ({ value: g.id, label: g.name })),
            ]}
          />
        </Field>
      ) : null}

      <Field>
        <FieldLabel>{t('crud.projectPathLabel')}</FieldLabel>
        <FieldRow>
          <div className={styles.cwdInputWrap}>
            <Folder size={15} aria-hidden="true" />
            <Input
              className={styles.cwdInput}
              value={defaultCwd}
              onChange={(event) => setDefaultCwd(event.target.value)}
              placeholder={t('crud.projectPathPlaceholder')}
              title={defaultCwd}
            />
          </div>
          <Button type="button" onClick={() => void browse()}>
            {t('term.browse')}
          </Button>
          <WslPathPicker onPick={pickDistroPath} />
        </FieldRow>
        <FieldHint>{t('crud.projectPathHint')}</FieldHint>
        {wslTarget ? <WslHint distro={wslTarget.distro} /> : null}
        {detectedConfig ? (
          <div
            style={{
              marginTop: 8,
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--accent)',
              background: 'var(--accent-faint)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 11,
            }}
          >
            <span>{t('crud.detectedConfigFound', { name: detectedConfig.name })}</span>
            <Button type="button" onClick={restoreDetected}>
              {t('crud.detectedConfigRestore')}
            </Button>
          </div>
        ) : null}
      </Field>

      {mode === 'agentSandbox' ? null : (
        <Field>
          <FieldLabel style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <GitBranch size={12} />
            <span>{t('crud.githubUrlLabel')}</span>
          </FieldLabel>
          <Input
            value={githubUrl}
            onChange={(e) => setGithubUrl(e.target.value)}
            placeholder="https://github.com/user/repository"
          />
          <FieldHint>{t('crud.githubUrlHint')}</FieldHint>
        </Field>
      )}

      <Field>
        <FieldLabel>{t('crud.colorLabel')}</FieldLabel>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {GROUP_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={t('crud.colorSwatch', { color: c })}
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: c,
                border: color === c ? '2px solid var(--fg)' : '2px solid transparent',
                cursor: 'pointer',
              }}
            />
          ))}

          {color && !GROUP_COLORS.some((preset) => preset === color) && (
            <button
              type="button"
              onClick={() => setIsColorPopoverOpen(true)}
              title={color}
              aria-label={t('crud.colorSwatch', { color })}
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: color,
                border: '2px solid var(--fg)',
                boxShadow: '0 0 0 1px var(--bg)',
                cursor: 'pointer',
              }}
            />
          )}

          {/* Full Palette / More Colors button */}
          <button
            type="button"
            onClick={() => setIsColorPopoverOpen(true)}
            title={t('crud.moreColors')}
            aria-label={t('crud.moreColors')}
            style={{
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: 'var(--panel-hover)',
              border: '1px solid var(--border-strong)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--fg-muted)',
              cursor: 'pointer',
            }}
          >
            <Palette size={13} />
          </button>
        </div>
      </Field>

      <ImageInput
        label={t('crud.iconLabel')}
        value={iconUrl}
        onChange={setIconUrl}
        onEnter={() => void submit()}
        previewColor={color}
        hint={t('crud.projectIconHint')}
      />

      {mode !== 'agentSandbox' ? (
        <div className={styles.terminalToggle}>
          <Switch
            checked={withTerminal}
            label={t('crud.openTerminalAfterCreate')}
            onChange={setWithTerminal}
          />
          <span>{t('crud.openTerminalAfterCreate')}</span>
        </div>
      ) : null}

      <ColorPalettePopover
        open={isColorPopoverOpen}
        onClose={() => setIsColorPopoverOpen(false)}
        onSelectColor={(selected) => setColor(selected)}
        selectedColor={color}
      />
    </Modal>
  )
}
