import { Minus, Monitor, Moon, Plus, RotateCcw, Sun } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { useSystemPrefersDark } from '../../../hooks/useSystemThemeSync'
import { APP_ICON_OPTIONS, getThemeIcon } from '../../../lib/appearance/themeIcons'
import { isLightTheme, themeLabel, useThemeOptions } from '../../../lib/appearance/themes'
import { followSystemFrom, type ThemeSlot } from '../../../lib/appearance/themeSync'
import { useT } from '../../../lib/i18n'
import { sidebarTabContributions, sidebarTabLabel, useContributions } from '../../../lib/plugins'
import { CHAT_FONT_SIZE_LIMITS, type Theme } from '../../../lib/types'
import { UI_ZOOM_LIMITS, useProjectsStore } from '../../../stores/projectsStore'
import { Segmented, SettingRow, SettingRows } from './appearance/appearanceControls'
import { AppearancePreview } from './appearance/AppearancePreview'
import { TerminalThemeGrid, ThemeGrid } from './appearance/ThemeTiles'
import appearance from './AppearancePage.module.css'
import styles from './PreferencesModal.module.css'
import { SettingsSection } from './primitives'

const OPACITY_PERCENT = { min: 60, max: 100, step: 5 } as const

export function AppearancePage() {
  const t = useT()
  const themeOptions = useThemeOptions()
  const contributedViews = useContributions(sidebarTabContributions)
  const systemDark = useSystemPrefersDark()
  const visualStyle = useProjectsStore((state) => state.preferences.visualStyle)
  const sidebarLayout = useProjectsStore((state) => state.preferences.sidebarLayout)
  const motionPreference = useProjectsStore((state) => state.preferences.motionPreference)
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const themeSync = useProjectsStore((state) => state.preferences.themeSync)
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
  const chatFontSize = useProjectsStore(
    (state) => state.preferences.chatFontSize ?? CHAT_FONT_SIZE_LIMITS.default,
  )
  const [editingSlot, setEditingSlot] = useState<ThemeSlot>(systemDark ? 'dark' : 'light')
  const setChatFontSize = (size: number) =>
    setPreferences({
      chatFontSize: Math.min(
        CHAT_FONT_SIZE_LIMITS.max,
        Math.max(CHAT_FONT_SIZE_LIMITS.min, Math.round(size)),
      ),
    })

  const following = themeSync.followSystem
  const shownTheme: Theme = following ? themeSync[editingSlot] : uiTheme
  const opacityPercent = Math.round(windowOpacity * 100)

  const chooseTheme = (theme: Theme) => {
    if (following) setPreferences({ themeSync: { ...themeSync, [editingSlot]: theme } })
    else setUiTheme(theme)
  }
  const setThemeMode = (mode: 'fixed' | 'system') => {
    if (mode === 'fixed') setPreferences({ themeSync: { ...themeSync, followSystem: false } })
    else setPreferences({ themeSync: followSystemFrom(themeSync, uiTheme, isLightTheme(uiTheme)) })
  }
  const slot = (id: ThemeSlot, label: string, icon: ReactNode) => (
    <button
      type="button"
      className={`${appearance.slot} ${editingSlot === id ? appearance.slotActive : ''}`}
      aria-pressed={editingSlot === id}
      onClick={() => setEditingSlot(id)}
    >
      {icon}
      <span className={appearance.slotCopy}>
        <small>{label}</small>
        <strong>{themeLabel(t, themeSync[id])}</strong>
      </span>
      {(id === 'dark') === systemDark ? (
        <span className={appearance.now}>{t('prefs.themeSlotNow')}</span>
      ) : null}
    </button>
  )
  const otherSlot: ThemeSlot = editingSlot === 'dark' ? 'light' : 'dark'

  return (
    <>
      <div className={appearance.previewBlock}>
        <AppearancePreview
          theme={shownTheme}
          terminalTheme={terminalTheme ?? shownTheme}
          visualStyle={visualStyle}
          sidebarLayout={sidebarLayout}
          label={t('prefs.appearancePreviewLabel')}
        />
        <span className={appearance.previewHint}>{t('prefs.appearancePreviewHint')}</span>
      </div>

      <SettingsSection
        id="ui-theme"
        title={t('prefs.uiTheme')}
        description={t('prefs.uiThemeDesc')}
      >
        <div className={appearance.themeHeader}>
          <Segmented
            value={following ? 'system' : 'fixed'}
            ariaLabel={t('prefs.uiTheme')}
            onChange={setThemeMode}
            options={[
              { value: 'fixed', label: t('prefs.themeModeFixed') },
              {
                value: 'system',
                label: t('prefs.themeModeSystem'),
                icon: <Monitor size={12} />,
              },
            ]}
          />
          {following ? <span className={appearance.hint}>{t('prefs.themeSystemHint')}</span> : null}
        </div>
        {following ? (
          <div className={appearance.slots}>
            {slot('light', t('prefs.themeSlotLight'), <Sun size={15} />)}
            {slot('dark', t('prefs.themeSlotDark'), <Moon size={15} />)}
          </div>
        ) : null}
        <ThemeGrid
          options={themeOptions}
          selected={shownTheme}
          badges={
            following
              ? {
                  [themeSync[otherSlot]]: t(
                    otherSlot === 'dark' ? 'prefs.themeSlotDark' : 'prefs.themeSlotLight',
                  ),
                }
              : undefined
          }
          onSelect={chooseTheme}
        />
      </SettingsSection>

      <SettingsSection
        id="terminal-theme"
        title={t('prefs.terminalTheme')}
        description={t('prefs.terminalThemeDesc')}
      >
        <TerminalThemeGrid
          options={themeOptions}
          selected={terminalTheme}
          uiTheme={shownTheme}
          onSelect={setTerminalTheme}
        />
      </SettingsSection>

      <SettingsSection id="layout" title={t('prefs.layout')} description={t('prefs.layoutDesc')}>
        <SettingRows>
          <SettingRow
            settingId="visual-style"
            title={t('prefs.visualStyle')}
            description={t('prefs.visualStyleDesc')}
          >
            <Segmented
              value={visualStyle}
              ariaLabel={t('prefs.visualStyle')}
              onChange={(value) => setPreferences({ visualStyle: value })}
              options={[
                { value: 'normal', label: t('prefs.visualStyleNormal') },
                { value: 'clean', label: t('prefs.visualStyleClean') },
              ]}
            />
          </SettingRow>
          <SettingRow
            settingId="sidebar-layout"
            title={t('prefs.sidebarLayout')}
            description={t('prefs.sidebarLayoutDesc')}
          >
            <Segmented
              value={sidebarLayout}
              ariaLabel={t('prefs.sidebarLayout')}
              onChange={(value) => setPreferences({ sidebarLayout: value })}
              options={[
                { value: 'sessions', label: t('prefs.sidebarLayoutSessions') },
                { value: 'minimal', label: t('prefs.sidebarLayoutMinimal') },
              ]}
            />
          </SettingRow>
          <SettingRow
            settingId="topbar-style"
            title={t('prefs.topbarStyle')}
            description={t('prefs.topbarStyleDesc')}
          >
            <Segmented
              value={topbarStyle}
              ariaLabel={t('prefs.topbarStyle')}
              onChange={(value) => setPreferences({ topbarStyle: value })}
              options={[
                { value: 'classic', label: t('prefs.topbarStyleClassic') },
                { value: 'three-areas', label: t('prefs.topbarStyleThreeAreas') },
              ]}
            />
          </SettingRow>
          {contributedViews.length === 0 ? (
            <SettingRow
              settingId="view-placement"
              title={t('prefs.viewPlacement')}
              description={t('prefs.viewPlacementEmpty')}
            >
              {null}
            </SettingRow>
          ) : (
            contributedViews.map((view, index) => {
              const label = sidebarTabLabel(t, view)
              return (
                <SettingRow
                  key={view.id}
                  settingId={index === 0 ? 'view-placement' : undefined}
                  title={label}
                  description={index === 0 ? t('prefs.viewPlacementDesc') : undefined}
                >
                  <Segmented
                    value={viewPlacements[view.id] ?? view.side}
                    ariaLabel={label}
                    onChange={(side) =>
                      setPreferences({ viewPlacements: { ...viewPlacements, [view.id]: side } })
                    }
                    options={[
                      { value: 'left', label: t('prefs.viewPlacementLeft') },
                      { value: 'right', label: t('prefs.viewPlacementRight') },
                    ]}
                  />
                </SettingRow>
              )
            })
          )}
        </SettingRows>
      </SettingsSection>

      <SettingsSection
        id="window"
        title={t('prefs.windowSection')}
        description={t('prefs.windowSectionDesc')}
      >
        <SettingRows>
          <SettingRow
            settingId="ui-zoom"
            title={t('prefs.uiZoom')}
            description={t('prefs.uiZoomDesc')}
          >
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
          </SettingRow>
          <SettingRow
            settingId="chat-font-size"
            title={t('prefs.chatFontSize')}
            description={t('prefs.chatFontSizeDesc')}
          >
            <div className={styles.zoomControl}>
              <button
                type="button"
                onClick={() => setChatFontSize(chatFontSize - CHAT_FONT_SIZE_LIMITS.step)}
                disabled={chatFontSize <= CHAT_FONT_SIZE_LIMITS.min}
                aria-label={t('prefs.chatFontSizeDecrease')}
              >
                <Minus size={15} />
              </button>
              <strong>{chatFontSize}px</strong>
              <button
                type="button"
                onClick={() => setChatFontSize(chatFontSize + CHAT_FONT_SIZE_LIMITS.step)}
                disabled={chatFontSize >= CHAT_FONT_SIZE_LIMITS.max}
                aria-label={t('prefs.chatFontSizeIncrease')}
              >
                <Plus size={15} />
              </button>
              <button
                type="button"
                onClick={() => setChatFontSize(CHAT_FONT_SIZE_LIMITS.default)}
                disabled={chatFontSize === CHAT_FONT_SIZE_LIMITS.default}
                aria-label={t('prefs.chatFontSizeReset')}
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </SettingRow>
          <SettingRow
            settingId="window-opacity"
            title={t('prefs.windowOpacity')}
            description={t('prefs.windowOpacityHint')}
          >
            <div className={appearance.opacity}>
              <input
                type="range"
                min={OPACITY_PERCENT.min}
                max={OPACITY_PERCENT.max}
                step={OPACITY_PERCENT.step}
                value={opacityPercent}
                onChange={(event) =>
                  setPreferences({ windowOpacity: Number(event.target.value) / 100 })
                }
                aria-label={t('prefs.windowOpacity')}
              />
              <span className={appearance.value}>{opacityPercent}%</span>
              <button
                type="button"
                className={appearance.iconButton}
                onClick={() => setPreferences({ windowOpacity: 1 })}
                disabled={windowOpacity === 1}
                aria-label={t('prefs.opacityReset')}
                title={t('prefs.opacityReset')}
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </SettingRow>
          <SettingRow
            settingId="motion"
            title={t('prefs.motion')}
            description={t('prefs.motionDesc')}
          >
            <Segmented
              value={motionPreference}
              ariaLabel={t('prefs.motion')}
              onChange={(value) => setPreferences({ motionPreference: value })}
              options={[
                { value: 'animated', label: t('prefs.motionAnimated') },
                { value: 'reduced', label: t('prefs.motionReduced') },
              ]}
            />
          </SettingRow>
          <SettingRow
            settingId="app-icon-theme"
            title={t('prefs.appIconTheme')}
            description={t('prefs.appIconThemeDesc')}
          >
            <div className={appearance.appIcons}>
              {APP_ICON_OPTIONS.map((icon) => (
                <button
                  key={icon.id}
                  type="button"
                  className={`${appearance.appIcon} ${appIconTheme === icon.id ? appearance.appIconActive : ''}`}
                  onClick={() => setPreferences({ appIconTheme: icon.id })}
                  aria-pressed={appIconTheme === icon.id}
                  aria-label={icon.label}
                  title={icon.label}
                >
                  <img src={getThemeIcon(icon.id, 64)} alt="" draggable={false} />
                </button>
              ))}
            </div>
          </SettingRow>
        </SettingRows>
      </SettingsSection>
    </>
  )
}
