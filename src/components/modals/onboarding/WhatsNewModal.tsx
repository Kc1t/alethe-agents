import { Newspaper } from 'lucide-react'

import { intlLocale, useT } from '../../../lib/i18n'
import {
  CHANGELOG_RELEASES,
  CURRENT_VERSION,
  formatReleaseDate,
} from '../../../lib/platform/changelogData'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import styles from './WhatsNewModal.module.css'

export function WhatsNewModal() {
  const t = useT()
  const locale = useProjectsStore((s) => s.preferences.language)
  const open = useUiStore((s) => s.openModal === 'whatsNew')
  const closeModal = useUiStore((s) => s.closeModal)
  const openModal = useUiStore((s) => s.openModal_)
  const updateInfo = useUiStore((s) => s.updateInfo)
  if (!open) return null

  const version = updateInfo?.version ?? updateInfo?.currentVersion ?? CURRENT_VERSION
  const hasUpdate = Boolean(updateInfo && updateInfo.version !== updateInfo.currentVersion)

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('whatsNew.title', { version })}
      width={480}
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('whatsNew.close')}
          </Button>
          {hasUpdate ? (
            <Button variant="primary" type="button" onClick={() => openModal('updateAvailable')}>
              {t('whatsNew.update')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className={styles.hero}>
        <span className={styles.icon}>
          <Newspaper size={18} />
        </span>
        <div>
          <strong>
            {hasUpdate ? t('whatsNew.pendingTitle', { version }) : t('whatsNew.subtitle')}
          </strong>
          <p>
            {hasUpdate && updateInfo
              ? t('whatsNew.pendingBody', { version: updateInfo.version })
              : t('whatsNew.body')}
          </p>
        </div>
      </div>
      {updateInfo?.notes ? (
        <div className={styles.notes}>{updateInfo.notes}</div>
      ) : (
        <div className={styles.releases}>
          {CHANGELOG_RELEASES.map((release) => (
            <section key={release.version} className={styles.release}>
              <h3 className={styles.releaseHeading}>
                {t('whatsNew.releaseHeading', {
                  version: release.version,
                  date: formatReleaseDate(release.date, intlLocale(locale)),
                })}
              </h3>
              <ul className={styles.list}>
                {release.noteKeys.map((key) => (
                  <li key={key}>{t(key)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Modal>
  )
}
