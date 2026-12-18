import { Folder, FolderCheck, ShieldCheck, Zap } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import {
  agentLabel,
  isAgentEnabled,
  resolveUnrestrictedFlag,
  useAgentTypes,
} from '../../../lib/agents/agentProviders'
import { useT } from '../../../lib/i18n'
import { pickDirectory } from '../../../lib/platform/dialog'
import { isWindows } from '../../../lib/platform/platform'
import { type AgentRuntimeProfile, type AgentType, isShellAgentType } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { AgentIcon } from '../../icons/AgentIcons'
import { Button } from '../../ui/Button'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { FieldRow } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { Modal } from '../../ui/Modal'
import { Pill, PillGroup } from '../../ui/Pill'
import picker from './agentPicker.module.css'
import terminalStyles from './NewTerminalModal.module.css'

export function NewSubTabModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'newSubTab')
  const context = useUiStore((s) => s.modalContext) as {
    projectId?: string
    terminalId?: string
  } | null
  const closeModal = useUiStore((s) => s.closeModal)
  const createSubTab = useProjectsStore((s) => s.createSubTab)
  const enabled = useProjectsStore((s) => s.preferences.enabledAgents)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )
  const terminal = useProjectsStore((s) => {
    if (!context?.projectId || !context?.terminalId) return null
    const project = s.projects.find((p) => p.id === context.projectId)
    return project?.terminals.find((item) => item.id === context.terminalId) ?? null
  })

  const [type, setType] = useState<AgentType>('shell')
  const [runtimeProfile, setRuntimeProfile] = useState<AgentRuntimeProfile>('lean')
  const [cwd, setCwd] = useState('')
  const [unrestricted, setUnrestricted] = useState<Partial<Record<AgentType, boolean>>>({})
  const [runAsAdmin, setRunAsAdmin] = useState(false)

  const visibleAgents = useAgentTypes()
    .filter((type) => isAgentEnabled(enabled, type))
    .map((type) => ({ type, label: agentLabel(type) }))
  const inheritedCwd = useMemo(() => {
    const activeTab =
      terminal?.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal?.tabs[0]
    return activeTab?.cwd?.trim() || terminal?.cwd?.trim() || ''
  }, [terminal])

  useEffect(() => {
    if (!open) return
    setCwd(inheritedCwd)
  }, [open, context?.projectId, context?.terminalId, inheritedCwd])

  const reset = () => {
    setType('shell')
    setRuntimeProfile('lean')
    setCwd('')
    setUnrestricted({})
    setRunAsAdmin(false)
  }

  const submit = () => {
    if (!context?.projectId || !context?.terminalId) return
    const flag = resolveUnrestrictedFlag(type)
    const extraArgs = unrestricted[type] && flag ? [flag] : undefined
    createSubTab(context.projectId, context.terminalId, {
      type,
      cwd: cwd.trim() || inheritedCwd,
      extraArgs,
      runAsAdmin: type === 'shell' && runAsAdmin,
      runtimeProfile,
    })
    reset()
    closeModal()
  }

  const browse = async () => {
    const dir = await pickDirectory({ defaultPath: cwd || inheritedCwd || undefined })
    if (dir) setCwd(dir)
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        closeModal()
      }}
      title={t('term.newSubTabTitle')}
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('term.cancel')}
          </Button>
          <Button variant="primary" type="button" onClick={submit} disabled={!context?.terminalId}>
            {t('term.add')}
          </Button>
        </>
      }
    >
      <Field>
        <FieldLabel>{t('term.type')}</FieldLabel>
        <div className={picker.list}>
          {visibleAgents.map((a) => {
            const active = type === a.type
            return (
              <button
                key={a.type}
                type="button"
                className={`${picker.row} ${active ? picker.rowActive : ''}`}
                onClick={() => setType(a.type)}
              >
                <span className={picker.rowIcon}>
                  <AgentIcon type={a.type} size={18} theme={terminalTheme} />
                </span>
                <span className={picker.rowLabel}>{a.label}</span>
                <span className={picker.rowEnd}>
                  {resolveUnrestrictedFlag(a.type) ? (
                    <button
                      type="button"
                      className={`${picker.cwdBtn} ${unrestricted[a.type] ? picker.boltActive : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setType(a.type)
                        setUnrestricted((u) => ({ ...u, [a.type]: !u[a.type] }))
                      }}
                      title={
                        unrestricted[a.type]
                          ? t('term.unrestrictedActive', {
                              flag: resolveUnrestrictedFlag(a.type) ?? '',
                            })
                          : t('term.unrestrictedEnable')
                      }
                      aria-label={t('term.unrestricted')}
                    >
                      <Zap size={14} className={unrestricted[a.type] ? picker.bolt : ''} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`${picker.cwdBtn} ${active && (cwd || inheritedCwd) ? picker.set : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setType(a.type)
                      void browse()
                    }}
                    title={
                      active && (cwd || inheritedCwd) ? cwd || inheritedCwd : t('term.chooseFolder')
                    }
                    aria-label={t('term.chooseFolder')}
                  >
                    {active && (cwd || inheritedCwd) ? (
                      <FolderCheck size={14} />
                    ) : (
                      <Folder size={14} />
                    )}
                  </button>
                </span>
              </button>
            )
          })}
        </div>
      </Field>
      {!isShellAgentType(type) ? (
        <Field>
          <FieldLabel>{t('term.runtimeProfile')}</FieldLabel>
          <PillGroup>
            {(['full', 'lean', 'diagnostic'] as const).map((profile) => (
              <Pill
                key={profile}
                type="button"
                selected={runtimeProfile === profile}
                onClick={() => setRuntimeProfile(profile)}
                title={t(`term.runtimeProfile.${profile}.desc`)}
              >
                {t(`term.runtimeProfile.${profile}`)}
              </Pill>
            ))}
          </PillGroup>
          <FieldHint>
            {type === 'opencode'
              ? t('term.runtimeProfile.opencodeNote')
              : t(`term.runtimeProfile.${runtimeProfile}.desc`)}
          </FieldHint>
        </Field>
      ) : null}
      {isWindows() && type === 'shell' ? (
        <button
          type="button"
          className={`${terminalStyles.permissionToggle} ${runAsAdmin ? terminalStyles.permissionToggleActive : ''}`}
          onClick={() => setRunAsAdmin((value) => !value)}
          aria-pressed={runAsAdmin}
        >
          <span className={terminalStyles.permissionToggleIcon}>
            <ShieldCheck size={16} />
          </span>
          <span className={terminalStyles.permissionToggleCopy}>
            <span className={terminalStyles.permissionToggleTitle}>{t('term.runAsAdmin')}</span>
            <span className={terminalStyles.permissionToggleDescription}>
              {t('term.runAsAdminDescription')}
            </span>
          </span>
          <span className={terminalStyles.permissionToggleState}>
            {runAsAdmin ? t('term.unrestrictedOn') : t('term.unrestrictedOff')}
          </span>
        </button>
      ) : null}
      <Field>
        <FieldLabel>{t('term.folderCwd')}</FieldLabel>
        <FieldRow>
          <Input
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            placeholder={inheritedCwd || t('term.defaultPlaceholder')}
          />
          <Button
            type="button"
            onClick={browse}
            aria-label={t('term.chooseFolder')}
            title={t('term.chooseFolder')}
          >
            <Folder size={14} />
          </Button>
        </FieldRow>
      </Field>
    </Modal>
  )
}
