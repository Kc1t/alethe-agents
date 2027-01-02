import { Activity, AlertTriangle, Pencil, RefreshCw } from 'lucide-react'
import { type MutableRefObject, type ReactElement, useId, useRef, useState } from 'react'

import { useUiStall } from '../../hooks/useUiStall'
import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { Button } from '../ui/Button'
import { memoryPressure } from './memoryPressure'
import { PomodoroTitleBarPill } from './PomodoroTitleBarPill'
import { RemoteDevicePill } from './RemoteDevicePill'
import { MemoryPillButton, Router9PillButton } from './TitleBarPills'
import styles from './TitleBarStatus.module.css'
import { UiStallPill } from './UiStallPill'

type Props = { activeRef: MutableRefObject<boolean> }

export function TitleBarStatus({ activeRef }: Props): ReactElement {
  const t = useT()
  const ramMb = useUiStore((s) => s.ramMb)
  const availableMb = useUiStore((s) => s.memoryStats?.system_available_mb)
  const openModal = useUiStore((s) => s.openModal_)
  const showMemory = useProjectsStore((s) => s.preferences.topbarShowMemory)
  const showRouter9 = useProjectsStore((s) => s.preferences.topbarShowRouter9)
  const showSync = useProjectsStore((s) => s.preferences.topbarShowSync)
  const stall = useUiStall()
  const pressure = memoryPressure(availableMb)
  const alert =
    pressure === 'critical' || pressure === 'high' ? 'danger' : stall ? 'warning' : undefined
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const label = t('ui.titlebar.usageStatus')

  return (
    <div
      className={styles.status}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false)
      }}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        trigger.current?.focus()
        setOpen(false)
      }}
    >
      <Button
        ref={trigger}
        type="button"
        size="sm"
        className={styles.trigger}
        data-alert={alert}
        aria-label={
          alert
            ? `${label}: ${t(alert === 'danger' ? 'ui.titlebar.memoryAlert' : 'ui.titlebar.stallAlert')}`
            : label
        }
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(true)}
      >
        <Activity size={14} aria-hidden="true" />
        {alert && <AlertTriangle size={12} aria-hidden="true" />}
      </Button>
      <div id={id} className={styles.popover} role="region" aria-label={label} hidden={!open}>
        {showMemory && ramMb !== null && (
          <div className={styles.row}>
            <span>{t('ui.titlebar.itemMemory')}</span>
            <MemoryPillButton ramMb={ramMb} />
          </div>
        )}
        <div className={styles.row}>
          <RemoteDevicePill activeRef={activeRef} />
        </div>
        {showRouter9 && (
          <div className={styles.row}>
            <Router9PillButton />
          </div>
        )}
        <div className={styles.row}>
          <UiStallPill />
        </div>
        <div className={styles.row}>
          <PomodoroTitleBarPill />
        </div>
        {showSync && (
          <Button
            type="button"
            size="sm"
            className={styles.usageRow}
            onClick={() => openModal('sync')}
          >
            <RefreshCw size={12} />
            {t('sync.title')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          className={styles.usageRow}
          onClick={() => openModal('topbarSettings')}
        >
          <Pencil size={12} />
          {t('ui.titlebar.customize')}
        </Button>
      </div>
    </div>
  )
}
