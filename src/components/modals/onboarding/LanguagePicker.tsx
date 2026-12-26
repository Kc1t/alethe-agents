import { LOCALES, useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { Dropdown } from '../../ui/Dropdown'
import styles from './LanguagePicker.module.css'

/** The way out for someone whose system is in another language than theirs. */
export function LanguagePicker() {
  const t = useT()
  const language = useProjectsStore((s) => s.preferences.language)
  const setLanguage = useProjectsStore((s) => s.setLanguage)
  return (
    <Dropdown
      value={language}
      options={LOCALES.map((locale) => ({ value: locale.id, label: locale.nativeName }))}
      onChange={(value) => {
        const locale = LOCALES.find((entry) => entry.id === value)
        if (locale) setLanguage(locale.id)
      }}
      ariaLabel={t('onboarding.language')}
      rootClassName={styles.root}
      className={styles.trigger}
    />
  )
}
