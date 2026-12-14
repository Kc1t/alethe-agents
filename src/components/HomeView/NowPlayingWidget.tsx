import { Music } from 'lucide-react'

import { useNowPlaying } from '../../hooks/useNowPlaying'
import { useT } from '../../lib/i18n'
import playerDockStyles from './HomePlayerDock.module.css'
import styles from './NowPlayingWidget.module.css'

type Props = {
  enabled: boolean
}

export function NowPlayingWidget({ enabled }: Props) {
  const t = useT()
  const { current } = useNowPlaying(enabled)

  // Keep the dock empty until real playback data is available.
  if (!current) return null

  return (
    <button
      type="button"
      className={`${playerDockStyles.nowPlaying} ${current.playing ? playerDockStyles.nowPlayingActive : ''}`}
      aria-label={current.playing ? t('widget.nowPlaying') : t('widget.lastTrack')}
    >
      <div className={playerDockStyles.nowPlayingCover}>
        {current.cover_url ? (
          <img
            src={current.cover_url}
            alt=""
            draggable={false}
            onError={(e) => {
              ;(e.currentTarget as HTMLImageElement).style.visibility = 'hidden'
            }}
          />
        ) : (
          <Music size={18} />
        )}
        {current.playing ? (
          <span className={playerDockStyles.nowPlayingCoverStatus}>
            <Equalizer />
          </span>
        ) : null}
      </div>
      <div className={playerDockStyles.nowPlayingInfo}>
        <div className={playerDockStyles.nowPlayingTrack}>{current.track}</div>
        <div className={styles.nowPlayingArtistRow}>
          <span className={playerDockStyles.nowPlayingArtist}>{current.artist}</span>
          {current.playing ? (
            <Equalizer />
          ) : (
            <span className={styles.nowPlayingIdle}>{t('widget.last')}</span>
          )}
        </div>
      </div>
    </button>
  )
}

function Equalizer() {
  const heights = [60, 100, 40, 80]
  return (
    <span className={playerDockStyles.equalizer} aria-hidden="true">
      {heights.map((h, i) => (
        <span key={i} className={playerDockStyles.eqBar} style={{ height: `${h}%` }} />
      ))}
    </span>
  )
}
