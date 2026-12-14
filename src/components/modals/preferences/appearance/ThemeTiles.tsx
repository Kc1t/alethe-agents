import { Check, ChevronDown } from 'lucide-react'
import { type CSSProperties, type ReactNode, useState } from 'react'

import { themeLabel, type ThemeOption } from '../../../../lib/appearance/themes'
import { useT } from '../../../../lib/i18n'
import type { Theme } from '../../../../lib/types'
import { terminalPalette } from '../../../XTermView/xtermThemes'
import styles from './ThemeTiles.module.css'

const COLLAPSED_TERMINAL_TILES = 8

function TileButton({
  active,
  name,
  badge,
  onClick,
  children,
}: {
  active: boolean
  name: string
  badge?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={`${styles.tile} ${active ? styles.tileActive : ''}`}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
      <span className={styles.tileName}>
        <span className={styles.tileLabel}>{name}</span>
        {active ? (
          <Check size={13} />
        ) : badge ? (
          <span className={styles.badge}>{badge}</span>
        ) : null}
      </span>
    </button>
  )
}

export type ThemeGridProps = {
  options: ThemeOption[]
  selected: Theme
  badges?: Partial<Record<Theme, string>>
  onSelect: (theme: Theme) => void
}

// Each miniature sits inside its own data-theme, so it shows that theme's real tokens
export function ThemeGrid({ options, selected, badges, onSelect }: ThemeGridProps) {
  const t = useT()
  return (
    <div className={styles.grid}>
      {options.map((option) => (
        <TileButton
          key={option.id}
          active={selected === option.id}
          name={themeLabel(t, option.id)}
          badge={badges?.[option.id]}
          onClick={() => onSelect(option.id)}
        >
          <span className={styles.window} data-theme={option.id} aria-hidden>
            <span className={styles.windowBar} />
            <span className={styles.windowSide}>
              <span />
              <span />
              <span />
            </span>
            <span className={styles.windowMain}>
              <span className={styles.lineStrong} />
              <span className={styles.lineSoft} />
              <span className={styles.accent} />
            </span>
          </span>
        </TileButton>
      ))}
    </div>
  )
}

function TerminalSample({ theme }: { theme: Theme }) {
  const palette = terminalPalette(theme)
  const color = (value: string): CSSProperties => ({ color: value })
  return (
    <span
      className={styles.terminal}
      style={{ background: palette.background, color: palette.foreground }}
      aria-hidden
    >
      <span style={color(palette.blue)}>❯</span> npm test
      {'\n'}
      <span style={color(palette.green)}>✓ 1914 passed</span>
      {'\n'}
      <span style={color(palette.red)}>✗ 0 failed</span>{' '}
      <span style={color(palette.yellow)}>⚠ 1</span>
    </span>
  )
}

export type TerminalThemeGridProps = {
  options: ThemeOption[]
  selected: Theme | null
  uiTheme: Theme
  onSelect: (theme: Theme | null) => void
}

export function TerminalThemeGrid({
  options,
  selected,
  uiTheme,
  onSelect,
}: TerminalThemeGridProps) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const selectedIndex = options.findIndex((option) => option.id === selected)
  const keepOpen = selectedIndex >= COLLAPSED_TERMINAL_TILES - 1
  const shown = expanded || keepOpen ? options : options.slice(0, COLLAPSED_TERMINAL_TILES - 1)
  return (
    <>
      <div className={styles.grid}>
        <TileButton
          active={selected === null}
          name={t('common.followUi')}
          onClick={() => onSelect(null)}
        >
          <TerminalSample theme={uiTheme} />
        </TileButton>
        {shown.map((option) => (
          <TileButton
            key={option.id}
            active={selected === option.id}
            name={themeLabel(t, option.id)}
            onClick={() => onSelect(option.id)}
          >
            <TerminalSample theme={option.id} />
          </TileButton>
        ))}
      </div>
      {shown.length < options.length ? (
        <button type="button" className={styles.more} onClick={() => setExpanded(true)}>
          {t('prefs.terminalThemeShowAll', { count: options.length + 1 })}
          <ChevronDown size={12} />
        </button>
      ) : null}
    </>
  )
}
