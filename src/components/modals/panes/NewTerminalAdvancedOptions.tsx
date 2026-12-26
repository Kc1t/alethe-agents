import { Grid2X2, Plus, ShieldCheck, SquareTerminal, Waypoints, Zap } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'

import type { useRouter9Runtime } from '../../../hooks/useRouter9Runtime'
import type { TFunction } from '../../../lib/i18n'
import { router9IsUp } from '../../../lib/router9'
import type { AgentType } from '../../../lib/types'
import { Input } from '../../ui/Input'
import { NEW_GRID, UNGROUPED_GRID } from './newTerminalConstants'
import styles from './NewTerminalModal.module.css'
import { RowSelect, type RowSelectOption } from './RowSelect'

interface NewTerminalAdvancedOptionsProps {
  t: TFunction
  advancedOn: (string | null)[]
  showGrid: boolean
  selectedGridId: string
  setSelectedGridId: Dispatch<SetStateAction<string>>
  gridOptions: RowSelectOption[]
  gridTitle: string
  newGridName: string
  setNewGridName: Dispatch<SetStateAction<string>>
  gridError: string
  setGridError: Dispatch<SetStateAction<string>>
  showUnrestricted: boolean
  type: AgentType
  unrestricted: Partial<Record<AgentType, boolean>>
  setUnrestricted: Dispatch<SetStateAction<Partial<Record<AgentType, boolean>>>>
  unrestrictedTitle: string
  unrestrictedHint: string
  showAdmin: boolean
  runAsAdmin: boolean
  setRunAsAdmin: Dispatch<SetStateAction<boolean>>
  showRouting: boolean
  useRouter9: boolean
  setUseRouter9: Dispatch<SetStateAction<boolean>>
  routingRemote: boolean
  router9: ReturnType<typeof useRouter9Runtime>
}

export function NewTerminalAdvancedOptions({
  t,
  advancedOn,
  showGrid,
  selectedGridId,
  setSelectedGridId,
  gridOptions,
  gridTitle,
  newGridName,
  setNewGridName,
  gridError,
  setGridError,
  showUnrestricted,
  type,
  unrestricted,
  setUnrestricted,
  unrestrictedTitle,
  unrestrictedHint,
  showAdmin,
  runAsAdmin,
  setRunAsAdmin,
  showRouting,
  useRouter9,
  setUseRouter9,
  routingRemote,
  router9,
}: NewTerminalAdvancedOptionsProps) {
  return (
    <details className={styles.advanced}>
      <summary>
        {t('term.advancedOptions')}
        <span className={styles.advancedHint}>
          {advancedOn.length > 0 ? advancedOn.join(' · ') : t('term.advancedOff')}
        </span>
      </summary>
      <div className={styles.advancedBody}>
        {showGrid ? (
          <div className={styles.field}>
            <span className={styles.fieldLabel}>
              <span className={styles.fieldLabelText}>{t('term.gridLabel')}</span>
            </span>
            <RowSelect
              field="grid"
              ariaLabel={t('term.gridLabel')}
              value={selectedGridId}
              options={gridOptions}
              onChange={(value) => {
                setSelectedGridId(value)
                setGridError('')
              }}
              icon={
                selectedGridId === UNGROUPED_GRID ? (
                  <SquareTerminal size={15} />
                ) : selectedGridId === NEW_GRID ? (
                  <Plus size={15} />
                ) : (
                  <Grid2X2 size={15} />
                )
              }
              title={gridTitle}
            />
            {selectedGridId === NEW_GRID ? (
              <Input
                value={newGridName}
                placeholder={t('projectGrid.name')}
                aria-label={t('projectGrid.name')}
                aria-invalid={Boolean(gridError)}
                autoFocus
                onChange={(event) => {
                  setNewGridName(event.target.value)
                  setGridError('')
                }}
              />
            ) : null}
            {gridError ? (
              <span className={styles.gridError} role="alert">
                {gridError}
              </span>
            ) : null}
          </div>
        ) : null}
        {showUnrestricted ? (
          <button
            type="button"
            className={`${styles.permissionToggle} ${unrestricted[type] ? `${styles.permissionToggleActive} ${styles.permissionToggleRisky}` : ''}`}
            onClick={() => setUnrestricted((value) => ({ ...value, [type]: !value[type] }))}
            aria-pressed={unrestricted[type]}
          >
            <span className={styles.permissionToggleIcon}>
              <Zap size={16} />
            </span>
            <span className={styles.permissionToggleCopy}>
              <span className={styles.permissionToggleTitle}>{unrestrictedTitle}</span>
              <span className={styles.permissionToggleDescription}>{unrestrictedHint}</span>
            </span>
            <span className={styles.permissionToggleState}>
              {unrestricted[type] ? t('term.unrestrictedOn') : t('term.unrestrictedOff')}
            </span>
          </button>
        ) : null}
        {showAdmin ? (
          <button
            type="button"
            className={`${styles.permissionToggle} ${runAsAdmin ? `${styles.permissionToggleActive} ${styles.permissionToggleRisky}` : ''}`}
            onClick={() => setRunAsAdmin((value) => !value)}
            aria-pressed={runAsAdmin}
          >
            <span className={styles.permissionToggleIcon}>
              <ShieldCheck size={16} />
            </span>
            <span className={styles.permissionToggleCopy}>
              <span className={styles.permissionToggleTitle}>{t('term.runAsAdmin')}</span>
              <span className={styles.permissionToggleDescription}>
                {t('term.runAsAdminDescription')}
              </span>
            </span>
            <span className={styles.permissionToggleState}>
              {runAsAdmin ? t('term.unrestrictedOn') : t('term.unrestrictedOff')}
            </span>
          </button>
        ) : null}

        {showRouting ? (
          <>
            <button
              type="button"
              className={`${styles.permissionToggle} ${useRouter9 ? styles.permissionToggleActive : ''}`}
              onClick={() => setUseRouter9((value) => !value)}
              aria-pressed={useRouter9}
            >
              <span className={styles.permissionToggleIcon}>
                <Waypoints size={16} />
              </span>
              <span className={styles.permissionToggleCopy}>
                <span className={styles.permissionToggleTitle}>{t('router9.routeToggle')}</span>
                <span className={styles.permissionToggleDescription}>
                  {routingRemote
                    ? t('router9.routeToggleDescRemote', { url: router9.config.remoteUrl })
                    : t('router9.routeToggleDesc')}
                </span>
              </span>
              <span className={styles.permissionToggleState}>
                {useRouter9 ? t('term.unrestrictedOn') : t('term.unrestrictedOff')}
              </span>
            </button>
            {useRouter9 && !routingRemote && !router9IsUp(router9.status) ? (
              <button
                type="button"
                className={styles.router9Start}
                disabled={router9.busy}
                onClick={() => void router9.start().catch(() => undefined)}
              >
                {router9.busy ? t('router9.starting') : t('router9.stoppedStart')}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  )
}
