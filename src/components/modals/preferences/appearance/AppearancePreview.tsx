import { Layers, Maximize2, Minus, MoreHorizontal, Plus } from 'lucide-react'
import { type CSSProperties, useState } from 'react'

import type { Preferences, Theme, VisualStyle } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { AgentIcon } from '../../../icons/AgentIcons'
import { Monogram } from '../../../ProjectSidebar/normalSidebarPrimitives'
import { terminalPalette } from '../../../XTermView/xtermThemes'
import styles from './AppearancePreview.module.css'
import { type PreviewRow, previewWorkspace } from './previewWorkspace'

const ROW_INDENT_PX = 14

export type AppearancePreviewProps = {
  theme: Theme
  terminalTheme: Theme
  visualStyle: VisualStyle
  sidebarLayout: Preferences['sidebarLayout']
  label: string
}

function PreviewSidebarRow({ row, theme }: { row: PreviewRow; theme: Theme }) {
  const indent: CSSProperties = { paddingLeft: 6 + row.depth * ROW_INDENT_PX }
  if (row.kind === 'group')
    return (
      <div className={`${styles.row} ${styles.groupRow}`} style={indent}>
        <Layers size={12} className={styles.groupIcon} />
        <span className={styles.rowName}>{row.name}</span>
      </div>
    )
  if (row.kind === 'project')
    return (
      <div className={styles.row} style={indent}>
        <Monogram name={row.name} iconUrl={row.iconUrl} color={row.color} size={14} />
        <span className={styles.rowName}>{row.name}</span>
      </div>
    )
  return (
    <div className={`${styles.row} ${styles.sessionRow}`} style={indent}>
      <AgentIcon type={row.agent} size={13} theme={theme} />
      <span className={styles.rowName}>{row.name}</span>
    </div>
  )
}

// Drawn inside data-theme and data-visual-style, so every token resolves to the chosen look
export function AppearancePreview({
  theme,
  terminalTheme,
  visualStyle,
  sidebarLayout,
  label,
}: AppearancePreviewProps) {
  const [workspace] = useState(() => previewWorkspace(useProjectsStore.getState()))
  const palette = terminalPalette(terminalTheme)
  const rows =
    sidebarLayout === 'minimal'
      ? workspace.rows.filter((row) => row.kind !== 'session')
      : workspace.rows
  const focus = workspace.focus
  const color = (value: string): CSSProperties => ({ color: value })

  return (
    <div
      className={styles.frame}
      data-theme={theme}
      data-visual-style={visualStyle}
      role="img"
      aria-label={label}
    >
      <div className={styles.titlebar}>
        {workspace.tabs.map((tab, index) => (
          <span key={tab.id} className={`${styles.tab} ${index === 0 ? styles.tabActive : ''}`}>
            <Monogram name={tab.name} iconUrl={tab.iconUrl} color={tab.color} size={12} />
            <span className={styles.rowName}>{tab.name}</span>
          </span>
        ))}
        <span className={styles.spacer} />
        <Minus size={11} className={styles.faint} />
        <Plus size={11} className={styles.faint} />
      </div>
      <div className={styles.body}>
        <div className={styles.sidebar}>
          {rows.map((row) => (
            <PreviewSidebarRow key={`${row.kind}:${row.id}`} row={row} theme={theme} />
          ))}
        </div>
        <div className={styles.workspace}>
          <div className={styles.pane}>
            <div className={styles.paneHeader}>
              {focus ? <AgentIcon type={focus.agent} size={13} theme={theme} /> : null}
              <span className={styles.rowName}>{focus?.session ?? workspace.tabs[0]?.name}</span>
              <span className={styles.spacer} />
              <Maximize2 size={10} className={styles.faint} />
              <MoreHorizontal size={11} className={styles.faint} />
            </div>
            <pre
              className={styles.terminal}
              style={{ background: palette.background, color: palette.foreground }}
            >
              <span style={color(palette.blue)}>{focus?.project ?? '~'} ❯</span> npm test
              {'\n'}
              <span style={color(palette.green)}> ✓</span> src/lib/sidebarOrder.test.ts{' '}
              <span style={color(palette.brightBlack)}>(6)</span>
              {'\n'}
              <span style={color(palette.green)}> ✓</span> 256 files · 1914 tests{' '}
              <span style={color(palette.brightBlack)}>14.2s</span>
              {'\n\n'}
              <span style={color(palette.magenta)}>Edit</span> src/App.tsx{' '}
              <span style={color(palette.green)}>+12</span>{' '}
              <span style={color(palette.red)}>-48</span>
              {'\n'}
              <span style={color(palette.yellow)}>warn</span> 'useMemo' is declared but never used
              {'\n'}
              <span style={color(palette.cyan)}>›</span> ready in 412 ms
            </pre>
          </div>
        </div>
      </div>
    </div>
  )
}
