import { useRef, useState } from 'react'

import { intlLocale, useT } from '../../lib/i18n'
import { type ChangelogRelease, SHOWN_RELEASES } from '../../lib/platform/changelogData'
import type { ReleasePart } from '../../lib/platform/releasePages/releasePage.types'
import { ALL_RELEASES_URL } from '../../lib/platform/releases'
import { openInBrowser } from '../../lib/tauri/filesystem'
import { useProjectsStore } from '../../stores/projectsStore'
import { Button } from '../ui/Button'
import { cx } from '../ui/cx'
import { Dropdown } from '../ui/Dropdown'
import { NewsBanner } from './NewsBanner'
import { ReleaseSection } from './ReleaseSection'
import { useReadingPart } from './useReadingPart'
import styles from './WhatsNewView.module.css'

function partsOf(release: ChangelogRelease): ReleasePart[] {
  return (
    release.page?.parts ?? [
      { id: 'changes', title: 'whatsNew.page.changes', list: release.noteKeys },
    ]
  )
}

/** The news of each version, opened as a tab after an update. */
export function WhatsNewView() {
  const t = useT()
  const language = useProjectsStore((s) => s.preferences.language)
  const always = useProjectsStore((s) => s.preferences.whatsNewAfterUpdate)
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  const [version, setVersion] = useState(SHOWN_RELEASES[0]?.version ?? '')
  const page = useRef<HTMLDivElement>(null)
  const { reading, follow, goTo } = useReadingPart(page, version)
  const release = SHOWN_RELEASES.find((item) => item.version === version)
  if (!release) return null
  const parts = partsOf(release)
  const date = new Date(release.date).toLocaleDateString(intlLocale(language), {
    dateStyle: 'long',
    timeZone: 'UTC',
  })

  return (
    <div ref={page} className={styles.page} onScroll={follow} tabIndex={-1}>
      <div className={cx(styles.sheet, parts.length === 1 && styles.short)}>
        <header>
          <NewsBanner />
          <div className={styles.title}>
            <div>
              <h1>{t('whatsNew.page.title', { version })}</h1>
              <p className={styles.date}>{t('whatsNew.page.date', { version, date })}</p>
            </div>
            <Dropdown
              value={version}
              onChange={setVersion}
              ariaLabel={t('whatsNew.page.pick')}
              rootClassName={styles.pick}
              options={SHOWN_RELEASES.map((item) => ({
                value: item.version,
                label: t('whatsNew.page.version', { version: item.version }),
              }))}
            />
          </div>
          {release.page ? <p className={styles.lead}>{t(release.page.lead)}</p> : null}
        </header>
        <article>
          {parts.map((part) => (
            <ReleaseSection key={part.id} part={part} version={version} />
          ))}
          <footer>
            <label>
              <input
                type="checkbox"
                checked={always}
                onChange={(event) => setPreferences({ whatsNewAfterUpdate: event.target.checked })}
              />
              {t('whatsNew.page.always')}
            </label>
            <Button
              variant="link"
              type="button"
              onClick={() => void openInBrowser(ALL_RELEASES_URL)}
            >
              {t('whatsNew.page.all')}
            </Button>
          </footer>
        </article>
        <nav aria-label={t('whatsNew.page.index')}>
          <strong>{t('whatsNew.page.index')}</strong>
          {parts.map((part) => (
            <button
              key={part.id}
              type="button"
              aria-current={reading === part.id || undefined}
              onClick={() => goTo(part.id)}
            >
              {t(part.title)}
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}
