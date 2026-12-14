import type { Dispatch, SetStateAction } from 'react'

import type { TFunction } from '../../../lib/i18n'
import type { WorktreeInfo } from '../../../lib/tauri'
import type { Project } from '../../../lib/types'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

interface EditProjectWorktreesTabProps {
  t: TFunction
  project: Project
  loadingWorktrees: boolean
  worktrees: WorktreeInfo[]
  handleRemoveWorktree: (agentId: string) => Promise<void>
  handleCleanupOrphans: () => Promise<void>
  isCleaningOrphans: boolean
  newAgentName: string
  setNewAgentName: Dispatch<SetStateAction<string>>
  creatingAgent: boolean
  handleCreateAgentEnv: () => Promise<void>
}

export function EditProjectWorktreesTab({
  t,
  project,
  loadingWorktrees,
  worktrees,
  handleRemoveWorktree,
  handleCleanupOrphans,
  isCleaningOrphans,
  newAgentName,
  setNewAgentName,
  creatingAgent,
  handleCreateAgentEnv,
}: EditProjectWorktreesTabProps) {
  return (
    <div>
      {/* --- RFC-003 Worktrees Ativos --- */}
      <hr
        style={{
          margin: '20px 0 16px',
          border: 'none',
          borderTop: '1px solid var(--border)',
        }}
      />
      <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
        Ambientes de Agentes Ativos (Worktrees)
      </h3>

      {loadingWorktrees ? (
        <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>Carregando worktrees...</div>
      ) : worktrees.length === 0 ? (
        <div style={{ fontSize: 11, color: 'var(--fg-muted)', fontStyle: 'italic' }}>
          No active worktrees or copies for this project.
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxHeight: 150,
            overflowY: 'auto',
          }}
        >
          {worktrees.map((wt) => (
            <div
              key={wt.agentId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-active)',
                border: '1px solid var(--border)',
                fontSize: 11,
              }}
            >
              <div style={{ overflow: 'hidden', marginRight: 12 }}>
                <div style={{ fontWeight: 600 }}>
                  Agent: {wt.agentId} ({wt.mode === 'gitWorktree' ? 'Worktree' : 'Copy'})
                </div>
                <div
                  style={{
                    fontSize: 10,
                    color: 'var(--fg-muted)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={wt.path}
                >
                  Ramo: <span style={{ fontFamily: 'monospace' }}>{wt.branch}</span> | Path:{' '}
                  {wt.path}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleRemoveWorktree(wt.agentId)}
                style={{
                  padding: '4px 8px',
                  fontSize: 10,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--status-failed-bg, #4c1d1d)',
                  color: '#ff8888',
                  border: 'none',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                Excluir
              </button>
            </div>
          ))}
        </div>
      )}
      {(project.orphanWorktrees?.length ?? 0) > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
          {(project.orphanWorktrees ?? []).map((orphan) => (
            <div
              key={orphan.path}
              style={{
                padding: '6px 10px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-active)',
                border: '1px solid var(--border)',
                fontSize: 10,
              }}
            >
              <div
                style={{
                  fontFamily: 'monospace',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  color: 'var(--fg-muted)',
                }}
                title={orphan.path}
              >
                {orphan.path}
              </div>
              {orphan.adminLockReason ? (
                <div style={{ marginTop: 2, color: 'var(--status-stopped)' }}>
                  {t('multiAgent.orphanAdminLocked', { reason: orphan.adminLockReason })}
                </div>
              ) : (orphan.cleanAttempts ?? 0) >= 3 ? (
                <div style={{ marginTop: 2, color: 'var(--status-stopped)' }}>
                  {t('multiAgent.orphanManualRemoval')}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {(project.orphanWorktrees?.length ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => void handleCleanupOrphans()}
          disabled={isCleaningOrphans}
          style={{
            marginTop: 8,
            padding: '4px 10px',
            fontSize: 11,
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-active)',
            border: '1px solid var(--border)',
            cursor: isCleaningOrphans ? 'default' : 'pointer',
            opacity: isCleaningOrphans ? 0.6 : 1,
          }}
        >
          {isCleaningOrphans
            ? t('multiAgent.cleaningOrphans')
            : t('multiAgent.cleanOrphans', { count: project.orphanWorktrees?.length ?? 0 })}
        </button>
      )}

      {/* 2.7 — gatilho manual de worktree */}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <Input
          style={{ flex: 1 }}
          placeholder={t('multiAgent.newEnvPlaceholder')}
          value={newAgentName}
          onChange={(e) => setNewAgentName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void handleCreateAgentEnv()}
        />
        <Button
          variant="primary"
          type="button"
          disabled={!newAgentName.trim() || creatingAgent || !project.terminals[0]?.cwd}
          onClick={() => void handleCreateAgentEnv()}
        >
          {creatingAgent ? t('multiAgent.creatingEnv') : t('multiAgent.createEnv')}
        </Button>
      </div>

      {/* --- RFC-006/007/008 — Ciclo de merge seguro --- */}
    </div>
  )
}
