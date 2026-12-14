import styles from './HomePlayerDock.module.css'
import { NowPlayingWidget } from './NowPlayingWidget'

/** The now-playing pill docked next to the avatar. */
export function HomePlayerDock() {
  return (
    <div className={styles.homePlayerDock}>
      <NowPlayingWidget enabled />
    </div>
  )
}
