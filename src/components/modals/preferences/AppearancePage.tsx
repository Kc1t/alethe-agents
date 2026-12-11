import { Check, Minus, Pause, Plus, RotateCcw, Waves } from 'lucide-react'
import { useMemo } from 'react'

import { useT } from '../../../lib/i18n'
import { sidebarTabContributions, sidebarTabLabel, useContributions } from '../../../lib/plugins'
import { APP_ICON_OPTIONS, getThemeIcon } from '../../../lib/themeIcons'
import { themeDescription, themeLabel, useThemeOptions } from '../../../lib/themes'
import type { MotionPreference, VisualStyle } from '../../../lib/types'
import { UI_ZOOM_LIMITS, useProjectsStore } from '../../../stores/projectsStore'
import { Dropdown } from '../../ui/Dropdown'
import controls from '../controls.module.css'
import styles from '../PreferencesModal.module.css'
import { SettingsSection } from './primitives'
import layout from './settingsLayout.module.css'

export function AppearancePage() {
  const t = useT()
  const themeOptions = useThemeOptions()
  const contributedViews = useContributions(sidebarTabContributions)
  const currentVisualStyle = useProjectsStore((state) => state.preferences.visualStyle)
  const currentSidebarLayout = useProjectsStore((state) => state.preferences.sidebarLayout)
  const currentMotionPreference = useProjectsStore((state) => state.preferences.motionPreference)
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const appIconTheme = useProjectsStore((state) => state.preferences.appIconTheme)
  const terminalTheme = useProjectsStore((state) => state.preferences.terminalTheme)
  const uiZoom = useProjectsStore((state) => state.preferences.uiZoom)
  const topbarStyle = useProjectsStore((state) => state.preferences.topbarStyle)
  const viewPlacements = useProjectsStore((state) => state.preferences.viewPlacements)
  const windowOpacity = useProjectsStore((state) => state.preferences.windowOpacity)
  const setUiTheme = useProjectsStore((state) => state.setUiTheme)
  const setTerminalTheme = useProjectsStore((state) => state.setTerminalTheme)
  const setUiZoom = useProjectsStore((state) => state.setUiZoom)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const terminalThemeOptions = useMemo(
    () => [
      { value: '', label: t('common.followUi') },
      ...themeOptions.map((theme) => ({
        value: theme.id,
        label: (
          <span className={controls.iconLabel}>
            <span className={styles.selectSwatches} aria-hidden>
              {theme.colors.map((color) => (
                <span key={color} style={{ background: color }} />
              ))}
            </span>
            {themeLabel(t, theme.id)}
          </span>
        ),
      })),
    ],
    [t, themeOptions],
  )
  const topbarOptions = useMemo(
    () => [
      { value: 'classic', label: t('prefs.topbarStyleClassic') },
      { value: 'three-areas', label: t('prefs.topbarStyleThreeAreas') },
    ],
    [t],
  )
  const placementOptions = useMemo(
    () => [
      { value: 'left', label: t('prefs.viewPlacementLeft') },
      { value: 'right', label: t('prefs.viewPlacementRight') },
    ],
    [t],
  )
  return (
    <>
      <SettingsSection
        id="visual-style"
        title={t('prefs.visualStyle')}
        description={t('prefs.visualStyleDesc')}
      >
        <div className={styles.visualStyleGrid}>
          {(['normal', 'clean'] as VisualStyle[]).map((visualStyle) => {
            const active = (currentVisualStyle ?? 'normal') === visualStyle
            return (
              <button
                key={visualStyle}
                type="button"
                className={`${styles.visualStyleOption} ${active ? styles.visualStyleActive : ''}`}
                onClick={() => setPreferences({ visualStyle })}
                aria-pressed={active}
              >
                <span
                  className={`${styles.visualStylePreview} ${
                    visualStyle === 'clean'
                      ? styles.visualStylePreviewClean
                      : styles.visualStylePreviewNormal
                  }`}
                  aria-hidden
                >
                  <span className={styles.previewToolbar} />
                  <span className={styles.previewSidebar}>
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className={styles.previewWorkspace}>
                    <span />
                    <span />
                  </span>
                </span>
                <span className={styles.visualStyleCopy}>
                  <strong>
                    {t(
                      visualStyle === 'clean'
                        ? 'prefs.visualStyleClean'
                        : 'prefs.visualStyleNormal',
                    )}
                  </strong>
                  <small>
                    {t(
                      visualStyle === 'clean'
                        ? 'prefs.visualStyleCleanDesc'
                        : 'prefs.visualStyleNormalDesc',
                    )}
                  </small>
                </span>
                {active ? <Check size={15} /> : null}
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        id="sidebar-layout"
        title={t('prefs.sidebarLayout')}
        description={t('prefs.sidebarLayoutDesc')}
      >
        <div className={styles.visualStyleGrid}>
          {(['sessions', 'minimal'] as const).map((sidebarLayout) => {
            const active = (currentSidebarLayout ?? 'sessions') === sidebarLayout
            const sessions = sidebarLayout === 'sessions'
            return (
              <button
                key={sidebarLayout}
                type="button"
                className={`${styles.visualStyleOption} ${active ? styles.visualStyleActive : ''}`}
                onClick={() => setPreferences({ sidebarLayout })}
                aria-pressed={active}
              >
                <span
                  className={`${styles.visualStylePreview} ${styles.visualStylePreviewNormal}`}
                  aria-hidden
                >
                  <span className={styles.previewToolbar} />
                  <span
                    className={`${styles.previewSidebar} ${sessions ? styles.previewSidebarRich : ''}`}
                  >
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className={styles.previewWorkspace}>
                    <span />
                    <span />
                  </span>
                </span>
                <span className={styles.visualStyleCopy}>
                  <strong>
                    {t(sessions ? 'prefs.sidebarLayoutSessions' : 'prefs.sidebarLayoutMinimal')}
                  </strong>
                  <small>
                    {t(
                      sessions
                        ? 'prefs.sidebarLayoutSessionsDesc'
                        : 'prefs.sidebarLayoutMinimalDesc',
                    )}
                  </small>
                </span>
                {active ? <Check size={15} /> : null}
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection id="motion" title={t('prefs.motion')} description={t('prefs.motionDesc')}>
        <div className={styles.visualStyleGrid}>
          {(['animated', 'reduced'] as MotionPreference[]).map((motionPreference) => {
            const active = currentMotionPreference === motionPreference
            return (
              <button
                key={motionPreference}
                type="button"
                className={`${styles.visualStyleOption} ${active ? styles.visualStyleActive : ''}`}
                onClick={() => setPreferences({ motionPreference })}
                aria-pressed={active}
              >
                <span
                  className={`${styles.motionPreview} ${
                    motionPreference === 'animated'
                      ? styles.motionPreviewAnimated
                      : styles.motionPreviewReduced
                  }`}
                  aria-hidden
                >
                  <span className={styles.motionPreviewLines}>
                    <span>··::==++**##</span>
                    <span>::--==++##%%</span>
                    <span>..::--++**@@</span>
                  </span>
                  {motionPreference === 'animated' ? <Waves size={18} /> : <Pause size={18} />}
                </span>
                <span className={styles.visualStyleCopy}>
                  <strong>
                    {t(
                      motionPreference === 'animated'
                        ? 'prefs.motionAnimated'
                        : 'prefs.motionReduced',
                    )}
                  </strong>
                  <small>
                    {t(
                      motionPreference === 'animated'
                        ? 'prefs.motionAnimatedDesc'
                        : 'prefs.motionReducedDesc',
                    )}
                  </small>
                </span>
                {active ? <Check size={15} /> : null}
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        id="ui-theme"
        title={t('prefs.uiTheme')}
        description={t('prefs.uiThemeDesc')}
      >
        <div className={styles.themeGrid}>
          {themeOptions.map((theme) => {
            const active = uiTheme === theme.id
            return (
              <button
                key={theme.id}
                type="button"
                className={active ? styles.themeActive : undefined}
                onClick={() => setUiTheme(theme.id)}
              >
                <span className={styles.swatches} aria-hidden>
                  {theme.colors.map((color) => (
                    <span key={color} style={{ background: color }} />
                  ))}
                </span>
                <span className={styles.themeName}>
                  <strong>{themeLabel(t, theme.id)}</strong>
                  {active ? <Check size={15} /> : null}
                </span>
                <span>{themeDescription(t, theme.id)}</span>
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        id="app-icon-theme"
        title={t('prefs.appIconTheme')}
        description={t('prefs.appIconThemeDesc')}
      >
        <div className={styles.appIconGrid}>
          {APP_ICON_OPTIONS.map((icon) => {
            const active = appIconTheme === icon.id
            return (
              <button
                key={icon.id}
                type="button"
                className={[styles.appIconOption, active ? styles.appIconOptionActive : '']
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setPreferences({ appIconTheme: icon.id })}
                aria-pressed={active}
              >
                <img
                  className={styles.appIconThumb}
                  src={getThemeIcon(icon.id, 64)}
                  alt=""
                  draggable={false}
                />
                <span className={styles.appIconLabel}>{icon.label}</span>
                {active ? <Check size={13} className={styles.appIconCheck} /> : null}
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        id="terminal-theme"
        title={t('prefs.terminalTheme')}
        description={t('prefs.terminalThemeDesc')}
      >
        <Dropdown
          rootClassName={layout.control}
          value={terminalTheme ?? ''}
          onChange={(value) => setTerminalTheme(value ? (value as typeof uiTheme) : null)}
          ariaLabel={t('prefs.terminalTheme')}
          options={terminalThemeOptions}
        />
      </SettingsSection>

      <SettingsSection id="ui-zoom" title={t('prefs.uiZoom')} description={t('prefs.uiZoomDesc')}>
        <div className={styles.zoomControl}>
          <button
            type="button"
            onClick={() => setUiZoom(uiZoom - UI_ZOOM_LIMITS.step)}
            disabled={uiZoom <= UI_ZOOM_LIMITS.min}
            aria-label={t('prefs.zoomDecrease')}
          >
            <Minus size={15} />
          </button>
          <strong>{Math.round(uiZoom * 100)}%</strong>
          <button
            type="button"
            onClick={() => setUiZoom(uiZoom + UI_ZOOM_LIMITS.step)}
            disabled={uiZoom >= UI_ZOOM_LIMITS.max}
            aria-label={t('prefs.zoomIncrease')}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            onClick={() => setUiZoom(1)}
            disabled={uiZoom === 1}
            aria-label={t('prefs.zoomReset')}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </SettingsSection>

      <SettingsSection
        id="topbar-style"
        title={t('prefs.topbarStyle')}
        description={t('prefs.topbarStyleDesc')}
      >
        <Dropdown
          rootClassName={layout.control}
          value={topbarStyle}
          onChange={(value) => setPreferences({ topbarStyle: value as 'classic' | 'three-areas' })}
          ariaLabel={t('prefs.topbarStyle')}
          options={topbarOptions}
        />
      </SettingsSection>

      <SettingsSection
        id="view-placement"
        title={t('prefs.viewPlacement')}
        description={t('prefs.viewPlacementDesc')}
      >
        {contributedViews.length === 0 ? (
          <div className={styles.mutedNote}>{t('prefs.viewPlacementEmpty')}</div>
        ) : (
          contributedViews.map((view) => {
            const label = sidebarTabLabel(t, view)
            return (
              <div key={view.id} className={styles.viewPlacementRow}>
                <span>{label}</span>
                <Dropdown
                  rootClassName={layout.control}
                  value={viewPlacements[view.id] ?? view.side}
                  onChange={(value) =>
                    setPreferences({
                      viewPlacements: {
                        ...viewPlacements,
                        [view.id]: value as 'left' | 'right',
                      },
                    })
                  }
                  ariaLabel={label}
                  options={placementOptions}
                />
              </div>
            )
          })
        )}
      </SettingsSection>

      <SettingsSection
        id="window-opacity"
        title={t('prefs.windowOpacity')}
        description={t('prefs.windowOpacityDesc')}
      >
        <div className={styles.opacityControl}>
          <input
            type="range"
            min="60"
            max="100"
            step="5"
            value={Math.round(windowOpacity * 100)}
            onChange={(event) =>
              setPreferences({ windowOpacity: Number(event.target.value) / 100 })
            }
            aria-label={t('prefs.windowOpacity')}
          />
          <strong>{Math.round(windowOpacity * 100)}%</strong>
          <button
            type="button"
            onClick={() => setPreferences({ windowOpacity: 1 })}
            disabled={windowOpacity === 1}
            aria-label={t('prefs.opacityReset')}
          >
            <RotateCcw size={15} />
          </button>
        </div>
        <p className={styles.experimentalHint}>{t('prefs.windowOpacityHint')}</p>
      </SettingsSection>
    </>
  )
}
