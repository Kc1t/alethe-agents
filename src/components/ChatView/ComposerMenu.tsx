import { Check, ChevronDown } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import chatViewStyles from './ChatView.module.css'
import { bar, barClass, type BarStage } from './composerBar'
import styles from './ComposerMenu.module.css'

export type MenuOption = { value: string; label: string; description: string }

export type MenuSection = { heading: string; icon?: ReactNode; options: MenuOption[] }

export type ComposerMenu = {
  label: string
  icon?: ReactNode
  sections: MenuSection[]
  value: string
  onSelect: (value: string) => void
  onOpen?: () => void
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
        <div
          className={`${chatViewStyles.pop} ${align === 'right' ? chatViewStyles.popRight : ''} ${wide ? chatViewStyles.popWide : ''}`}
          role="menu"
        >
          {sections.map((section, index) => (
            <div key={section.heading}>
              {index > 0 ? <hr className={styles.popRule} /> : null}
              <div className={styles.popHead}>
                {section.icon}
                {section.heading}
              </div>
              {section.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === value}
                  className={styles.opt}
                  onClick={() => {
                    onSelect(option.value)
                    setOpen(false)
                  }}
                >
                  <span className={styles.optName}>{option.label}</span>
                  <span className={styles.optDesc}>{option.description}</span>
                  {option.value === value ? <Check size={14} className={styles.optCheck} /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
