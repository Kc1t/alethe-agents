import {
  canFallBackToName,
  MAX_TIMEOUT_SECONDS,
} from '../../../../lib/orchestrator/orchestrationSettings'
import type {
  OrchestrationRole,
  OrchestrationSettings,
  OrchestrationSkillSettings,
} from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'

type OrchestrationSettingsApi = {
  settings: OrchestrationSettings
  save: (patch: Partial<OrchestrationSettings>) => void
  saveRole: (index: number, patch: Partial<OrchestrationRole>) => void
  saveSkill: (patch: Partial<OrchestrationSkillSettings>) => void
}

export function withValidFallbacks(roles: OrchestrationRole[]): OrchestrationRole[] {
  return roles.map((role) =>
    role.fallback && !canFallBackToName(role, role.fallback, roles)
      ? { ...role, fallback: null }
      : role,
  )
}

// A whole number of seconds from an input, null when left empty, undefined when out of range.
export function secondsFrom(raw: string): number | null | undefined {
  if (raw.trim() === '') return null
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 && value <= MAX_TIMEOUT_SECONDS ? value : undefined
}

export function useOrchestrationSettings(): OrchestrationSettingsApi {
  const settings = useProjectsStore((state) => state.preferences.orchestration)
  const setPreferences = useProjectsStore((state) => state.setPreferences)

  const save = (patch: Partial<OrchestrationSettings>) => {
    const current = useProjectsStore.getState().preferences.orchestration
    setPreferences({
      orchestration: {
        ...current,
        ...patch,
        ...(patch.roles ? { roles: withValidFallbacks(patch.roles) } : {}),
      },
    })
  }
  const saveRole = (index: number, patch: Partial<OrchestrationRole>) => {
    const { roles } = useProjectsStore.getState().preferences.orchestration
    save({ roles: roles.map((role, i) => (i === index ? { ...role, ...patch } : role)) })
  }
  const saveSkill = (patch: Partial<OrchestrationSkillSettings>) => {
    const { skill } = useProjectsStore.getState().preferences.orchestration
    save({ skill: { ...skill, ...patch } })
  }

  return { settings, save, saveRole, saveSkill }
}
