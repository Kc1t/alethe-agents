import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  FolderGit2,
  FolderSearch,
  GitBranch,
  RefreshCw,
} from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'

import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { useT } from '../../lib/i18n'
import { type DiscoveredRepository, gitListBranches } from '../../lib/tauri'
import styles from './GitRepoBar.module.css'

type PickerOption = { value: string; label: string; hint?: string; badge?: number }

type PickerProps = {
  icon: ReactNode
  caption: string
  value: string
  current: string
  badge?: number
  disabled?: boolean
  options: PickerOption[] | null
  onOpen?: () => void
  onPick: (value: string) => void
  empty: string
}

function Picker({
  icon,
  caption,
  value,
  current,
  badge,
  disabled,
  options,
  onOpen,
  onPick,
  empty,
}: PickerProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  useOnClickOutside(ref, () => setOpen(false), open)
  useOnEscape(() => setOpen(false), open)
  return (
    <div ref={ref} className={styles.picker}>
      <button
        type="button"
        className={`${styles.pickerButton} ${open ? styles.pickerOpen : ''}`}
        disabled={disabled}
        aria-expanded={open}
        title={`${caption}: ${value}`}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen((shown) => !shown)
        }}
      >
        <span className={styles.pickerIcon}>{icon}</span>
        <span className={styles.value}>{value}</span>
        {badge ? <span className={styles.badge}>{badge}</span> : null}
        <ChevronDown size={13} className={styles.chevron} />
      </button>
      {open ? (
        <div className={styles.menu} role="listbox">
          {options === null ? <p className={styles.menuNote}>{t('git.loading')}</p> : null}
          {options?.length === 0 ? <p className={styles.menuNote}>{empty}</p> : null}
          {options?.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === current}
              className={styles.option}
              onClick={() => {
                setOpen(false)
                onPick(option.value)
              }}
            >
              <span className={styles.optionCheck}>
                {option.value === current ? <Check size={12} /> : null}
              </span>
              <span className={styles.optionText}>
                <span>{option.label}</span>
                {option.hint ? <span className={styles.optionHint}>{option.hint}</span> : null}
              </span>
              {option.badge ? <span className={styles.badge}>{option.badge}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export type GitRepoBarProps = {
  repositories: DiscoveredRepository[]
  selected: string
  counts: Record<string, number>
  onSelectRepository: (root: string) => void
  branch: string
  detached: boolean
  ahead: number
  behind: number
  busy: boolean
  loading: boolean
  onSwitchBranch: (branch: string) => void
  onSync: () => void
  onRefresh: () => void
  onReveal: () => void
}

export function GitRepoBar({
  repositories,
  selected,
  counts,
  onSelectRepository,
  branch,
  detached,
  ahead,
  behind,
  busy,
  loading,
  onSwitchBranch,
  onSync,
  onRefresh,
  onReveal,
}: GitRepoBarProps) {
  const t = useT()
  const [branches, setBranches] = useState<string[] | null>(null)
  const current = repositories.find((repo) => repo.root === selected)
  const othersWithChanges = repositories.filter(
    (repo) => repo.root !== selected && (counts[repo.root] ?? 0) > 0,
  ).length

  return (
    <div className={styles.bar}>
      <div className={styles.pickers}>
        <Picker
          icon={<FolderGit2 size={13} />}
          caption={t('git.bar.repository')}
          value={current?.name ?? selected}
          current={selected}
          badge={othersWithChanges || undefined}
          disabled={repositories.length < 2}
          options={repositories.map((repo) => ({
            value: repo.root,
            label: repo.name,
            hint: repo.relative || undefined,
            badge: counts[repo.root] || undefined,
          }))}
          onPick={onSelectRepository}
          empty={t('git.bar.noRepositories')}
        />
        <Picker
          icon={<GitBranch size={13} />}
          caption={t('git.bar.branch')}
          value={detached ? t('git.detached') : branch}
          current={branch}
          disabled={busy}
          options={branches?.map((name) => ({ value: name, label: name })) ?? null}
          onOpen={() => {
            setBranches(null)
            gitListBranches(selected)
              .then(setBranches)
              .catch(() => setBranches([]))
          }}
          onPick={(name) => {
            if (name !== branch) onSwitchBranch(name)
          }}
          empty={t('git.bar.noBranches')}
        />
      </div>
      <div className={styles.tools}>
        <button
          type="button"
          className={styles.syncButton}
          disabled={busy || detached}
          onClick={onSync}
          title={t('git.sync.title', { ahead, behind })}
          aria-label={t('git.sync.title', { ahead, behind })}
        >
          <ArrowDown size={12} />
          {behind}
          <ArrowUp size={12} />
          {ahead}
        </button>
        <button
          type="button"
          className={styles.tool}
          onClick={onReveal}
          title={t('files.revealFolder')}
          aria-label={t('files.revealFolder')}
        >
          <FolderSearch size={13} />
        </button>
        <button
          type="button"
          className={styles.tool}
          onClick={onRefresh}
          disabled={loading || busy}
          title={t('git.refresh')}
          aria-label={t('git.refresh')}
        >
          <RefreshCw size={13} className={loading ? styles.spinning : undefined} />
        </button>
      </div>
    </div>
  )
}
