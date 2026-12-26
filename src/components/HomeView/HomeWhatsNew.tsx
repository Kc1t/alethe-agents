import { intlLocale, useT } from '../../lib/i18n'
import { CHANGELOG_RELEASES, formatReleaseDate } from '../../lib/platform/changelogData'
import type { Locale } from '../../lib/types'
import styles from './HomeWhatsNew.module.css'

const NOTES_LIMIT = 4

type Props = {
  language: Locale
  onOpenAll: () => void
}

export function HomeWhatsNew({ language, onOpenAll }: Props) {
  const t = useT()
  const release = CHANGELOG_RELEASES[0]
  if (!release) return null
  const hidden = release.noteKeys.length - NOTES_LIMIT
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span className={styles.version}>v{release.version}</span>
        <span className={styles.date}>{formatReleaseDate(release.date, intlLocale(language))}</span>
      </div>
      <ul className={styles.notes}>
        {release.noteKeys.slice(0, NOTES_LIMIT).map((key) => (
          <li key={key} className={styles.note}>
            {t(key)}
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <button type="button" className={styles.more} onClick={onOpenAll}>
          {t('home.whatsNewMore', { n: hidden })}
        </button>
      ) : null}
    </div>
  )
}
