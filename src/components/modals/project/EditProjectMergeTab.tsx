import type { Dispatch, SetStateAction } from 'react'

import type { TFunction } from '../../../lib/i18n'
import type { Project } from '../../../lib/types'
import type { MergeState } from '../../../stores/mergeStore.types'
import { getProjectRepoRoot } from '../../../stores/projectsStore'
import { Button } from '../../ui/Button'
import { Dropdown } from '../../ui/Dropdown'
import { Field, FieldLabel } from '../../ui/Field'
import { inputClassName } from '../../ui/Input/inputClassName'

type MergePostAction = 'relocateToNewBranch' | 'relocateKeepSession' | 'closeTerminal'

interface EditProjectMergeTabProps {
  t: TFunction
  project: Project
  merge: MergeState
  branches: string[]
  mergeSource: string
  setMergeSource: Dispatch<SetStateAction<string>>
  mergeTarget: string
  setMergeTarget: Dispatch<SetStateAction<string>>
  mergePostAction: MergePostAction
  setMergePostActionState: Dispatch<SetStateAction<MergePostAction>>
}

export function EditProjectMergeTab({
  t,
  project,
  merge,
  branches,
  mergeSource,
  setMergeSource,
  mergeTarget,
  setMergeTarget,
  mergePostAction,
  setMergePostActionState,
}: EditProjectMergeTabProps) {
  return (
    <div>
      <hr
        style={{
          margin: '20px 0 16px',
          border: 'none',
          borderTop: '1px solid var(--border)',
        }}
      />
      <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>{t('merge.sectionTitle')}</h3>

      {branches.length < 2 ? (
        <div style={{ fontSize: 11, color: 'var(--fg-muted)', fontStyle: 'italic' }}>
          {t('merge.needBranches')}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <Field style={{ flex: 1 }}>
              <FieldLabel>{t('merge.sourceLabel')}</FieldLabel>
              <Dropdown
                className={inputClassName}
                value={mergeSource}
                onChange={setMergeSource}
                ariaLabel={t('merge.sourceLabel')}
                options={branches.map((b) => ({ value: b, label: b }))}
              />
            </Field>
            <Field style={{ flex: 1 }}>
              <FieldLabel>{t('merge.targetLabel')}</FieldLabel>
              <Dropdown
                className={inputClassName}
                value={mergeTarget}
                onChange={setMergeTarget}
                ariaLabel={t('merge.targetLabel')}
                options={branches.map((b) => ({ value: b, label: b }))}
              />
            </Field>
          </div>

          <Field style={{ marginTop: 8 }}>
            <FieldLabel>{t('merge.postActionLabel')}</FieldLabel>
            <div style={{ display: 'flex', gap: 16, marginTop: 4, flexWrap: 'wrap' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="mergePostAction"
                  value="relocateToNewBranch"
                  checked={mergePostAction === 'relocateToNewBranch'}
                  onChange={() => setMergePostActionState('relocateToNewBranch')}
                />
                {t('merge.postActionRelocateChat')}
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  cursor: 'not-allowed',
                  opacity: 0.6,
                }}
                title={t('merge.postActionRelocateSessionDisabledHint')}
              >
                <input
                  type="radio"
                  name="mergePostAction"
                  value="relocateKeepSession"
                  checked={mergePostAction === 'relocateKeepSession'}
                  disabled
                  onChange={() => {}}
                />
                {t('merge.postActionRelocateSession')}
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="mergePostAction"
                  value="closeTerminal"
                  checked={mergePostAction === 'closeTerminal'}
                  onChange={() => setMergePostActionState('closeTerminal')}
                />
                {t('merge.postActionClose')}
              </label>
            </div>
            <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 6 }}>
              {t('merge.postActionHint')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--status-waiting)', marginTop: 4 }}>
              {t('merge.postActionRelocateSessionDisabledHint')}
            </div>
          </Field>

          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Button
              type="button"
              disabled={
                !mergeSource ||
                !mergeTarget ||
                mergeSource === mergeTarget ||
                merge.phase === 'analyzing'
              }
              onClick={() => {
                const repoPath = getProjectRepoRoot(project)
                if (repoPath) void merge.analyze(project, repoPath, mergeSource, mergeTarget)
              }}
            >
              {merge.phase === 'analyzing' ? t('merge.analyzing') : t('merge.analyze')}
            </Button>
            <Button
              variant="primary"
              type="button"
              disabled={
                !mergeSource ||
                !mergeTarget ||
                mergeSource === mergeTarget ||
                merge.phase === 'preparing' ||
                merge.phase === 'resolving' ||
                merge.phase === 'finalizing_commit' ||
                merge.phase === 'branch_diverged' ||
                merge.phase === 'rebase_attempt'
              }
              onClick={() => {
                const repoPath = getProjectRepoRoot(project)
                if (repoPath) void merge.start(project, repoPath, mergeSource, mergeTarget)
              }}
            >
              {t('merge.start')}
            </Button>
            {merge.phase === 'resolving' && (
              <>
                <Button
                  type="button"
                  disabled={merge.isFinalizing}
                  onClick={() => void merge.finalize()}
                >
                  {merge.isFinalizing ? t('merge.finalizing') : t('merge.finalize')}
                </Button>
                <Button
                  type="button"
                  disabled={merge.isFinalizing}
                  onClick={() => void merge.abort()}
                >
                  {t('merge.abort')}
                </Button>
              </>
            )}
            {merge.phase === 'failed' && (
              <>
                <Button
                  type="button"
                  disabled={merge.isFinalizing}
                  onClick={() => void merge.retry()}
                >
                  {merge.isFinalizing
                    ? t('merge.finalizing')
                    : t('merge.retry', { count: merge.retryCount })}
                </Button>
                <Button
                  type="button"
                  disabled={merge.isFinalizing}
                  onClick={() => void merge.abort()}
                >
                  {t('merge.abort')}
                </Button>
              </>
            )}
            {(merge.phase === 'finalizing_commit' ||
              merge.phase === 'branch_diverged' ||
              merge.phase === 'rebase_attempt') && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: 11,
                  color: 'var(--fg-muted)',
                }}
              >
                {t('merge.finalizing')}
              </div>
            )}
            {merge.phase === 'terminal_error' && (
              <Button
                type="button"
                disabled={merge.isFinalizing}
                onClick={() => void merge.abort()}
              >
                {merge.isFinalizing ? t('merge.cleaningUp') : t('merge.forceCleanup')}
              </Button>
            )}
          </div>

          {merge.analysis && (
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--fg-muted)' }}>
              {merge.analysis.clean
                ? t('merge.analysisClean')
                : t('merge.analysisConflicts', { count: merge.analysis.conflicts.length })}
              {!merge.analysis.clean && (
                <div style={{ marginTop: 4, fontFamily: 'monospace', fontSize: 10 }}>
                  {merge.analysis.conflicts.slice(0, 8).map((c) => (
                    <div key={c.path}>
                      {c.path} · {c.class}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {merge.phase === 'resolving' && (
            <div
              style={{
                marginTop: 8,
                fontSize: 11,
                color: 'var(--status-working, var(--fg-muted))',
              }}
            >
              {t('merge.resolvingHint')}
            </div>
          )}
          {merge.outcome && !merge.outcome.merged && (
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--status-stopped)' }}>
              {t('merge.blockedTitle', { stage: merge.outcome.stage })}
            </div>
          )}
          {merge.phase === 'merged' && (
            <div
              style={{
                marginTop: 8,
                fontSize: 11,
                color: 'var(--status-active, var(--fg))',
              }}
            >
              {t('merge.mergedTitle')}
            </div>
          )}
          {merge.phase === 'terminal_error' && (
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--status-stopped)' }}>
              {t('merge.terminalErrorHint')}
            </div>
          )}
          {merge.phase === 'failed' && merge.adminLockReason && (
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--status-stopped)' }}>
              {t('merge.adminLockedReason', { reason: merge.adminLockReason })}
            </div>
          )}
          {merge.error && (
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--status-stopped)' }}>
              {merge.error}
            </div>
          )}
        </>
      )}
    </div>
  )
}
