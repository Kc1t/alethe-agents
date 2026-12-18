import { X } from 'lucide-react'
import { forwardRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import styles from './LinkMenu.module.css'
import type { LinkMenuPosition } from './linkMenuPosition'

export type LinkMenuItem = {
  id: string
  icon: ReactNode
  label: string
  onSelect: () => void
}

type LinkMenuProps = {
  text: string
  position: LinkMenuPosition
  items: LinkMenuItem[]
  label: string
  closeLabel: string
  onClose: () => void
}

export const LinkMenu = forwardRef<HTMLDivElement, LinkMenuProps>(function LinkMenu(
  { text, position, items, label, closeLabel, onClose },
  ref,
) {
  return createPortal(
    <div
      ref={ref}
      className={styles.menu}
      style={{ left: position.x, top: position.y }}
      role="menu"
      aria-label={label}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) event.preventDefault()
      }}
    >
      <div className={styles.header}>
        <span className={styles.text} title={text}>
          {text}
        </span>
        <button
          type="button"
          className={styles.close}
          onClick={onClose}
          title={closeLabel}
          aria-label={closeLabel}
        >
          <X size={14} />
        </button>
      </div>
      <div className={styles.items}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.item}
            role="menuitem"
            onClick={() => {
              item.onSelect()
              onClose()
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
})
