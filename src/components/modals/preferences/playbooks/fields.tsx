import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { Dropdown, type DropdownOption } from '../../../ui/Dropdown'
import { usePlaybooks } from './context'
import styles from './Playbooks.module.css'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      {children}
    </div>
  )
}

export function Row({ children, wideFirst }: { children: ReactNode; wideFirst?: boolean }) {
  return (
    <div className={wideFirst ? `${styles.row} ${styles.rowWideFirst}` : styles.row}>
      {children}
    </div>
  )
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  allowCustom,
  customLabel,
  className,
}: {
  value: string
  options: DropdownOption[]
  onChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
  allowCustom?: boolean
  customLabel?: (value: string) => ReactNode
  className?: string
}) {
  return (
    <Dropdown
      value={value}
      options={options}
      onChange={(next) => {
        if (next !== value) onChange(next)
      }}
      ariaLabel={ariaLabel}
      disabled={disabled}
      className={`${styles.select} ${className ?? ''}`}
      searchable={allowCustom}
      allowCustomValue={allowCustom}
      customOptionLabel={customLabel}
    />
  )
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={styles.check}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  )
}

export function Checks({ children }: { children: ReactNode }) {
  return <div className={styles.checks}>{children}</div>
}

function useDraft<T>(value: T, format: (value: T) => string) {
  const [draft, setDraft] = useState(() => format(value))
  const committed = useRef(value)
  useEffect(() => {
    if (Object.is(committed.current, value)) return
    committed.current = value
    setDraft(format(value))
  }, [value, format])
  return { draft, setDraft, committed }
}

const formatNumber = (value: number) => String(value)
const formatText = (value: string) => value

export function NumberField({
  value,
  min,
  max,
  onCommit,
  ariaLabel,
}: {
  value: number
  min: number
  max: number
  onCommit: (value: number) => void
  ariaLabel: string
}) {
  const { draft, setDraft, committed } = useDraft(value, formatNumber)
  const parse = (raw: string) => {
    const next = Math.round(Number(raw))
    return raw.trim() !== '' && next >= min && next <= max ? next : null
  }
  const apply = (raw: string) => {
    const next = parse(raw)
    if (next === null || next === committed.current) return
    committed.current = next
    onCommit(next)
  }
  return (
    <input
      className={styles.input}
      type="number"
      min={min}
      max={max}
      value={draft}
      aria-label={ariaLabel}
      onChange={(event) => {
        setDraft(event.target.value)
        apply(event.target.value)
      }}
      onBlur={() => {
        if (parse(draft) === null) setDraft(String(committed.current))
      }}
    />
  )
}

export function TextField({
  value,
  onCommit,
  ariaLabel,
  multiline,
  allowEmpty,
}: {
  value: string
  onCommit: (value: string) => void
  ariaLabel: string
  multiline?: boolean
  allowEmpty?: boolean
}) {
  const { draft, setDraft, committed } = useDraft(value, formatText)
  const apply = (raw: string) => {
    const next = raw.trim()
    if ((!next && !allowEmpty) || next === committed.current) return
    committed.current = next
    onCommit(next)
  }
  const change = (raw: string) => {
    setDraft(raw)
    apply(raw)
  }
  const blur = () => {
    if (!draft.trim() && !allowEmpty) setDraft(committed.current)
  }
  return multiline ? (
    <textarea
      className={`${styles.input} ${styles.textarea}`}
      value={draft}
      aria-label={ariaLabel}
      onChange={(event) => change(event.target.value)}
      onBlur={blur}
    />
  ) : (
    <input
      className={styles.input}
      type="text"
      value={draft}
      aria-label={ariaLabel}
      spellCheck={false}
      onChange={(event) => change(event.target.value)}
      onBlur={blur}
    />
  )
}

export function Facts({ rows }: { rows: Array<[string, ReactNode | null | undefined]> }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== '')
  if (!shown.length) return null
  return (
    <dl className={styles.facts}>
      {shown.map(([label, value]) => (
        <div key={label} className={styles.fact}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h4>{title}</h4>
      {children}
    </section>
  )
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className={styles.hint}>{children}</p>
}

export function PanelHead({
  kind,
  title,
  mark,
}: {
  kind: string
  title: string
  mark?: ReactNode
}) {
  return (
    <>
      <div className={styles.kind}>{kind}</div>
      <h2 className={styles.panelTitle}>
        {mark}
        {title}
      </h2>
    </>
  )
}

export function MoveButtons({
  index,
  count,
  onMove,
  onRemove,
  name,
}: {
  index: number
  count: number
  onMove: (to: number) => void
  onRemove: () => void
  name: string
}) {
  const { t } = usePlaybooks()
  return (
    <span className={styles.mini}>
      <button
        type="button"
        aria-label={t('playbooks.moveUp', { name })}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      >
        <ArrowUp size={12} />
      </button>
      <button
        type="button"
        aria-label={t('playbooks.moveDown', { name })}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDown size={12} />
      </button>
      <button type="button" aria-label={t('playbooks.remove', { name })} onClick={onRemove}>
        <X size={12} />
      </button>
    </span>
  )
}

export function move<T>(list: T[], from: number, to: number) {
  if (to < 0 || to >= list.length) return
  ;[list[from], list[to]] = [list[to], list[from]]
}
