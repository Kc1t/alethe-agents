import { type ReactElement, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { SHOWN_RELEASES } from '../../../lib/platform/changelogData'
import { useUiStore } from '../../../stores/uiStore'
import { releaseHighlights } from '../../HomeView/scene/sceneModel'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Tab, TabList } from '../../ui/Tabs'
import { runReleaseAction } from '../../WhatsNewView/runReleaseAction'
import styles from './LearnAletheModal.module.css'
import { LearnDrawing } from './LearnDrawing'
import { LEARN_LESSONS } from './learnLessons'

const LEARN_WIDTH = 720
const NEWS_PAGE = LEARN_LESSONS.length
const PAGE_COUNT = NEWS_PAGE + 1
export function LearnAletheModal(): ReactElement {
  const t = useT()
  const close = useUiStore((s) => s.closeModal)
  const context = useUiStore((s) => s.modalContext)
  const [page, setPage] = useState(() => (context?.news === true ? NEWS_PAGE : 0))
  const release = SHOWN_RELEASES[0]
  const lesson = LEARN_LESSONS[page]
  const titles = [
    ...LEARN_LESSONS.map((lesson) => t(lesson.title)),
    t('home.learn.new', { version: release?.version ?? '' }),
  ]
  const select = (index: number): void => {
    setPage(index)
  }
  return (
    <Modal open onClose={close} title={t('home.learnAlethe')} width={LEARN_WIDTH}>
      <div className={styles.learn}>
        <TabList
          className={styles.tabs}
          aria-label={t('home.learnAlethe')}
          aria-orientation="vertical"
          onKeyDown={(event) => {
            const delta =
              event.key === 'ArrowDown' || event.key === 'ArrowRight'
                ? 1
                : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
                  ? -1
                  : 0
            if (!delta) return
            event.preventDefault()
            const index = (page + delta + PAGE_COUNT) % PAGE_COUNT
            select(index)
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus()
          }}
        >
          {titles.map((title, index) => (
            <Tab
              key={title}
              id={`learn-tab-${index}`}
              aria-controls="learn-panel"
              selected={page === index}
              tabIndex={page === index ? 0 : -1}
              onClick={() => select(index)}
            >
              {title}
            </Tab>
          ))}
        </TabList>
        <section
          id="learn-panel"
          role="tabpanel"
          aria-labelledby={`learn-tab-${page}`}
          className={styles.lesson}
        >
          {lesson ? (
            <>
              <LearnDrawing lesson={lesson.id} />
              <h2>{t(lesson.heading)}</h2>
              <p>{t(lesson.text)}</p>
            </>
          ) : (
            <div className={styles.news}>
              {release &&
                releaseHighlights(release).map((highlight) => (
                  <article key={highlight.title}>
                    <div>
                      <h3>{t(highlight.title)}</h3>
                      {highlight.text && <p>{t(highlight.text)}</p>}
                    </div>
                    {highlight.action && (
                      <Button
                        size="sm"
                        onClick={() => {
                          close()
                          if (highlight.action) runReleaseAction(highlight.action.action)
                        }}
                      >
                        {t(highlight.action.label)}
                      </Button>
                    )}
                  </article>
                ))}
            </div>
          )}
          <footer>
            {page === NEWS_PAGE ? (
              <Button
                variant="link"
                onClick={() => {
                  close()
                  useUiStore.getState().openWhatsNew()
                }}
              >
                {t('home.learn.allVersions')}
              </Button>
            ) : (
              <span>{t('home.learn.progress', { n: page + 1, total: PAGE_COUNT })}</span>
            )}
            <Button
              variant="primary"
              onClick={() => (page === NEWS_PAGE ? close() : select(page + 1))}
            >
              {t(page === NEWS_PAGE ? 'home.learn.done' : 'home.learn.next')}
            </Button>
          </footer>
        </section>
      </div>
    </Modal>
  )
}
