import { Music } from 'lucide-react'

import { useNowPlaying } from '../../hooks/useNowPlaying'
import { useT } from '../../lib/i18n'
import homeViewStyles from './HomeView.module.css'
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
      className={`${homeViewStyles.nowPlaying} ${current.playing ? homeViewStyles.nowPlayingActive : ''}`}
      aria-label={current.playing ? t('widget.nowPlaying') : t('widget.lastTrack')}
    >
      <div className={homeViewStyles.nowPlayingCover}>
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
          <span className={homeViewStyles.nowPlayingCoverStatus}>
            <Equalizer />
          </span>
        ) : null}
      </div>
      <div className={homeViewStyles.nowPlayingInfo}>
        <div className={homeViewStyles.nowPlayingTrack}>{current.track}</div>
        <div className={styles.nowPlayingArtistRow}>
          <span className={homeViewStyles.nowPlayingArtist}>{current.artist}</span>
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
    <span className={homeViewStyles.equalizer} aria-hidden="true">
      {heights.map((h, i) => (
        <span key={i} className={homeViewStyles.eqBar} style={{ height: `${h}%` }} />
      ))}
    </span>
  )
}
