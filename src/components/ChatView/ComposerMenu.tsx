import { ArrowLeft, Check, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import { IconButton } from '../ui/IconButton'
import chatViewStyles from './ChatView.module.css'
import { bar, barClass, type BarStage } from './composerBar'
import styles from './ComposerMenu.module.css'
import { matchOptions } from './slashCommands'

/** A whole turn of the icon. OpenCode often answers too soon for anyone to see it move. */
const TURN_MS = 900
const oneTurn = () => new Promise((resolve) => setTimeout(resolve, TURN_MS))

export type MenuOption = { value: string; label: string; description: string }

export type MenuSection = {
  heading: string
  icon?: ReactNode
  /** Tells apart the groups under one heading. */
  detail?: string
  options: MenuOption[]
  /** The ones the menu opens with. The others are one click away, next to a search. */
  few?: MenuOption[]
}

export type ComposerMenu = {
  label: string
  icon?: ReactNode
  sections: MenuSection[]
  value: string
  onSelect: (value: string) => void
  onOpen?: () => void
  /** Brings the options up to date while the menu is open. Resolves to whether it could. */
  onRefresh?: () => Promise<boolean>
}

type Props = ComposerMenu & {
  mono?: boolean
  align?: 'left' | 'right'
  wide?: boolean
  fold?: BarStage
  drop?: BarStage
}

export function Menu({
  label,
  icon,
  sections,
  value,
  onSelect,
  onOpen,
  onRefresh,
  mono = false,
  align = 'left',
  wide = false,
  fold,
  drop,
}: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={ref} className={`${styles.menuAnchor} ${barClass(fold, drop)}`}>
      <button
        type="button"
        className={`${chatViewStyles.pill} ${mono ? chatViewStyles.pillMono : ''} ${open ? chatViewStyles.pillOpen : ''}`}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        {icon}
        <span className={`${chatViewStyles.pillLabel} ${bar.label}`}>{label}</span>
        <ChevronDown size={11} className={`${styles.chev} ${bar.chev}`} />
      </button>
      {open ? (
        <Popup
          className={`${chatViewStyles.pop} ${align === 'right' ? chatViewStyles.popRight : ''} ${wide ? chatViewStyles.popWide : ''}`}
          sections={sections}
          value={value}
          onSelect={(next) => {
            onSelect(next)
            setOpen(false)
          }}
          onRefresh={onRefresh}
        />
      ) : null}
    </div>
  )
}

const keyOf = ({ heading, detail = '' }: MenuSection) => `${heading} ${detail}`

type PopupProps = Pick<ComposerMenu, 'sections' | 'value' | 'onSelect' | 'onRefresh'> & {
  className: string
}

function Popup({ className, sections, value, onSelect, onRefresh }: PopupProps) {
  const t = useT()
  const [view, setView] = useState<'few' | 'all' | 'back'>('few')
  const [term, setTerm] = useState('')
  /** The groups with their options in sight. The others show how many they have. */
  const [unfolded, setUnfolded] = useState(() =>
    sections.filter(({ options }) => options.some((option) => option.value === value)).map(keyOf),
  )
  const [refresh, setRefresh] = useState<'idle' | 'busy' | 'failed'>('idle')
  const showsAll = view === 'all'
  const hasMore = sections.some(({ few, options }) => few && few.length < options.length)
  const groups = sections
    // What is always there in full, such as the combos, has nothing more to show
    .filter(({ few }) => few || !showsAll)
    .map(({ few, ...section }) => ({
      ...section,
      options: showsAll ? matchOptions(section.options, term) : (few ?? section.options),
    }))
    .filter(({ options }) => options.length > 0)
  const folds = showsAll && !term && groups.length > 1
  const toggle = (key: string) =>
    setUnfolded((keys) =>
      keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key],
    )

  const refreshList = async (ask: () => Promise<boolean>) => {
    setRefresh('busy')
    const [isDone] = await Promise.all([ask(), oneTurn()])
    setRefresh(isDone ? 'idle' : 'failed')
  }
  const refreshButton = onRefresh ? (
    <>
      <IconButton
        type="button"
        size="sm"
        role={showsAll ? undefined : 'menuitem'}
        disabled={refresh === 'busy'}
        title={t('chatMode.model.refresh')}
        aria-label={t('chatMode.model.refresh')}
        onClick={() => void refreshList(onRefresh)}
      >
        <RefreshCw size={13} className={refresh === 'busy' ? styles.spinning : undefined} />
      </IconButton>
      {refresh === 'failed' ? (
        <p className={styles.failed} role="status">
          {t('chatMode.model.refreshFailed')}
        </p>
      ) : null}
    </>
  ) : null

  return (
    <div className={`${className} ${showsAll ? styles.all : ''}`}>
      {showsAll ? (
        <div className={styles.find}>
          <IconButton
            type="button"
            size="sm"
            aria-label={t('common.back')}
            onClick={() => {
              setView('back')
              setTerm('')
            }}
          >
            <ArrowLeft size={14} />
          </IconButton>
          <input
            autoFocus
            value={term}
            placeholder={t('chatMode.model.search')}
            aria-label={t('chatMode.model.search')}
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={(event) => {
              const first = groups[0]?.options[0]
              if (event.key === 'Enter' && term && first) onSelect(first.value)
            }}
          />
          {refreshButton}
        </div>
      ) : null}
      {groups.length === 0 ? (
        <p className={styles.none} role="status">
          {t('chatMode.model.noMatch')}
        </p>
      ) : (
        <div className={styles.list} role="menu">
          {groups.map((group, index) => {
            const { heading, detail, icon, options } = group
            const key = keyOf(group)
            const isOpen = !folds || unfolded.includes(key)
            const head = (
              <>
                {icon}
                {heading} {folds ? <span className={styles.popCount}>{options.length}</span> : null}
                {detail ? <span className={styles.popDetail}>{detail}</span> : null}
              </>
            )
            return (
              <div key={key} className={folds ? styles.folding : undefined}>
                {index > 0 ? <hr className={styles.popRule} /> : null}
                {folds ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-expanded={isOpen}
                    className={`${styles.popHead} ${styles.popFold}`}
                    onClick={() => toggle(key)}
                  >
                    <ChevronRight size={12} />
                    {head}
                  </button>
                ) : (
                  <div className={styles.popHead}>{head}</div>
                )}
                {isOpen
                  ? options.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={option.value === value}
                        className={styles.opt}
                        onClick={() => onSelect(option.value)}
                      >
                        <span className={styles.optName}>{option.label}</span>
                        <span className={styles.optDesc}>{option.description}</span>
                        {option.value === value ? (
                          <Check size={14} className={styles.optCheck} />
                        ) : null}
                      </button>
                    ))
                  : null}
              </div>
            )
          })}
          {(hasMore || refreshButton) && !showsAll ? (
            <div className={styles.foot}>
              {hasMore ? (
                <button
                  type="button"
                  role="menuitem"
                  // The button that was in focus went away with the list
                  autoFocus={view === 'back'}
                  className={styles.more}
                  onClick={() => setView('all')}
                >
                  {t('chatMode.model.more')}
                  <ChevronRight size={14} />
                </button>
              ) : null}
              {refreshButton}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
