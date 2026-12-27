import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import type { ReleasePart } from '../../lib/platform/releasePages/releasePage.types'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import { cx } from '../ui/cx'
import { releasePicture } from './releasePictures'
import { RichText } from './RichText'
import { runReleaseAction } from './runReleaseAction'
import styles from './WhatsNewView.module.css'

/** One subject of a version: what it is, how it looks and a button to try it. */
export function ReleaseSection({ part, version }: { part: ReleasePart; version: string }) {
  const t = useT()
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const language = useProjectsStore((s) => s.preferences.language)
  const { picture } = part
  const source = picture ? releasePicture(version, picture.name, language) : null

  return (
    <section data-part={part.id} className={styles.part}>
      <h2>{t(part.title)}</h2>
      <div className={cx(picture?.beside && styles.beside)}>
        <div>
          {part.agents ? (
            <div className={styles.team}>
              {part.agents.map((agent) => (
                <span key={agent}>
                  <AgentIcon type={agent} size={20} theme={theme} />
                  {agentLabel(agent)}
                </span>
              ))}
            </div>
          ) : null}
          {part.text?.map((key) => (
            <p key={key}>
              <RichText text={t(key)} />
            </p>
          ))}
          {part.list ? (
            <ul>
              {part.list.map((key) => (
                <li key={key}>
                  <RichText text={t(key)} />
                </li>
              ))}
            </ul>
          ) : null}
          {part.actions && picture?.beside ? <Actions part={part} /> : null}
        </div>
        {picture && source ? (
          <figure>
            <img src={source} alt={t(picture.alt)} draggable={false} />
          </figure>
        ) : null}
      </div>
      {part.actions && !picture?.beside ? <Actions part={part} /> : null}
    </section>
  )
}

function Actions({ part }: { part: ReleasePart }) {
  const t = useT()
  return (
    <div className={styles.actions}>
      {part.actions?.map(({ label, action }, index) => (
        <Button
          key={label}
          type="button"
          variant={index === 0 ? 'primary' : 'secondary'}
          onClick={() => runReleaseAction(action)}
        >
          {t(label)}
        </Button>
      ))}
    </div>
  )
}
