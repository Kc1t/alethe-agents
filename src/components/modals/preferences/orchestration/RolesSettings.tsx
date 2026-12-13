import { Plus } from 'lucide-react'
import { useState } from 'react'

import { agentLabel } from '../../../../lib/agentProviders'
import { useT } from '../../../../lib/i18n'
import { isOrchestrationName } from '../../../../lib/orchestrationSettings'
import type { OrchestrationRole } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import controls from '../../controls.module.css'
import { RoleCard } from './RoleCard'
import styles from './RolesSettings.module.css'
import { useCodexModels } from './useCodexModels'
import { useOrchestrationSettings } from './useOrchestrationSettings'

type NameDraft = { index: number; base: string; text: string }

function nextRoleName(roles: readonly OrchestrationRole[]): string {
  const taken = new Set(roles.map((role) => role.name))
  let n = 1
  while (taken.has(`role-${n}`)) n += 1
  return `role-${n}`
}

export function RolesSettings() {
  const t = useT()
  const { settings, save, saveRole } = useOrchestrationSettings()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const codex = useCodexModels()
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  // A name being typed that cannot be saved yet, tied to the saved name of its row.
  const [nameDraft, setNameDraft] = useState<NameDraft | null>(null)
  const roles = settings.roles

  // A rename is saved only once the orchestrator accepts the name and no other row for the same
  // orchestrator has it, so it can never hand one role's name, and what that role allows, to another.
  const renameRole = (index: number, role: OrchestrationRole, text: string) => {
    const next = text.trim()
    const taken = roles.some(
      (other, i) => i !== index && other.name === next && other.orchestrator === role.orchestrator,
    )
    if (!isOrchestrationName(next) || taken) {
      setNameDraft({ index, base: role.name, text: next })
      return
    }
    setNameDraft(null)
    // Roles that fall back to this one follow it to its new name, unless another row keeps it.
    const follow = !roles.some((other, i) => i !== index && other.name === role.name)
    save({
      roles: roles.map((other, i) =>
        i === index
          ? { ...other, name: next }
          : follow && other.fallback === role.name
            ? { ...other, fallback: next }
            : other,
      ),
    })
  }

  const addRole = () => {
    save({
      roles: [
        ...roles,
        {
          name: nextRoleName(roles),
          agent: 'codex',
          model: null,
          effort: null,
          readOnly: false,
          timeoutSeconds: null,
        },
      ],
    })
    setOpenIndex(roles.length)
  }

  const removeRole = (index: number) => {
    save({ roles: roles.filter((_, i) => i !== index) })
    setOpenIndex(null)
    setNameDraft(null)
  }

  return (
    <div className={styles.list}>
      {roles.length === 0 ? (
        <p className={styles.empty}>{t('prefs.orchestrationRolesEmpty')}</p>
      ) : (
        roles.map((role, index) => {
          const name = role.name || String(index + 1)
          // Rows for different orchestrators can share a name, so the label tells them apart.
          const label = role.orchestrator
            ? t('prefs.orchestrationRoleOnOrchestrator', {
                name,
                agent: agentLabel(role.orchestrator),
              })
            : name
          const draft =
            nameDraft && nameDraft.index === index && nameDraft.base === role.name
              ? nameDraft.text
              : null
          return (
            <RoleCard
              key={index}
              role={role}
              index={index}
              label={label}
              roles={roles}
              open={openIndex === index}
              nameDraft={draft}
              codex={codex}
              theme={uiTheme}
              onToggle={() => setOpenIndex(openIndex === index ? null : index)}
              onRename={(text) => renameRole(index, role, text)}
              onChange={(patch) => saveRole(index, patch)}
              onRemove={() => removeRole(index)}
            />
          )
        })
      )}
      <button
        type="button"
        className={`${controls.btn} ${controls.btnSm} ${styles.addButton}`}
        onClick={addRole}
      >
        <Plus size={14} />
        {t('prefs.orchestrationAddRole')}
      </button>
    </div>
  )
}
