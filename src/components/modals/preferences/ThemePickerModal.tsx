import { Check } from 'lucide-react'

import { themeDescription, themeLabel, useThemeOptions } from '../../../lib/appearance/themes'
import { useT } from '../../../lib/i18n'
import type { VisualStyle } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Pill, PillGroup } from '../../ui/Pill'
import prefs from './PreferencesModal.module.css'
import styles from './ThemePickerModal.module.css'

const VISUAL_STYLES: VisualStyle[] = ['normal', 'clean']

export function ThemePickerModal() {
  const t = useT()
  const themeOptions = useThemeOptions()
  const open = useUiStore((s) => s.openModal === 'themePicker')
  const closeModal = useUiStore((s) => s.closeModal)
  const uiTheme = useProjectsStore((s) => s.preferences.uiTheme)
  const terminalTheme = useProjectsStore((s) => s.preferences.terminalTheme)
  const visualStyle = useProjectsStore((s) => s.preferences.visualStyle)
  const setUiTheme = useProjectsStore((s) => s.setUiTheme)
  const setTerminalTheme = useProjectsStore((s) => s.setTerminalTheme)
  const setPreferences = useProjectsStore((s) => s.setPreferences)

  const done = () => {
    setPreferences({
      setupWalkthrough: {
        ...useProjectsStore.getState().preferences.setupWalkthrough,
        appearance: true,
      },
    })
    closeModal()
  }

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('themePicker.title')}
      width={620}
      footer={
        <>
          <FieldHint style={{ marginRight: 'auto' }}>{t('walkthrough.appearanceFooter')}</FieldHint>
          <Button variant="primary" type="button" onClick={done}>
            {t('walkthrough.done')}
          </Button>
        </>
      }
    >
      <div className={styles.themeGrid}>
        {themeOptions.map((theme) => {
          const active = uiTheme === theme.id
          return (
            <button
              key={theme.id}
              type="button"
              className={`${styles.themeCard} ${active ? styles.themeCardActive : ''}`}
              onClick={() => setUiTheme(theme.id)}
            >
              <span className={styles.themeSwatches} aria-hidden>
                {theme.colors.map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
              </span>
              <span className={styles.themeTitleRow}>
                <strong>{themeLabel(t, theme.id)}</strong>
                {active ? <Check size={15} /> : null}
              </span>
              <span className={styles.themeDescription}>{themeDescription(t, theme.id)}</span>
            </button>
          )
        })}
      </div>

      <Field style={{ marginTop: 16 }}>
        <FieldLabel>{t('prefs.visualStyle')}</FieldLabel>
        <div className={prefs.visualStyleGrid}>
          {VISUAL_STYLES.map((style) => {
            const active = (visualStyle ?? 'normal') === style
            const clean = style === 'clean'
            return (
              <button
                key={style}
                type="button"
                className={`${prefs.visualStyleOption} ${active ? prefs.visualStyleActive : ''}`}
                onClick={() => setPreferences({ visualStyle: style })}
                aria-pressed={active}
              >
                <span
                  className={`${styles.visualStylePreview} ${
                    clean ? styles.visualStylePreviewClean : styles.visualStylePreviewNormal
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
                  <strong>{t(clean ? 'prefs.visualStyleClean' : 'prefs.visualStyleNormal')}</strong>
                  <small>
                    {t(clean ? 'prefs.visualStyleCleanDesc' : 'prefs.visualStyleNormalDesc')}
                  </small>
                </span>
                {active ? <Check size={15} /> : null}
              </button>
            )
          })}
        </div>
      </Field>

      <Field style={{ marginTop: 16 }}>
        <FieldLabel>{t('prefs.terminalTheme')}</FieldLabel>
        <PillGroup>
          <Pill
            type="button"
            selected={terminalTheme === null}
            onClick={() => setTerminalTheme(null)}
          >
            {t('common.followUi')}
          </Pill>
          {themeOptions.map((theme) => (
            <Pill
              key={theme.id}
              type="button"
              selected={terminalTheme === theme.id}
              onClick={() => setTerminalTheme(theme.id)}
            >
              {themeLabel(t, theme.id)}
            </Pill>
          ))}
        </PillGroup>
      </Field>
    </Modal>
  )
}
