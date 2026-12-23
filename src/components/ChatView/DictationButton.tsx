import { Loader2, Mic, Square } from 'lucide-react'
import type { CSSProperties } from 'react'

import { useT } from '../../lib/i18n'
import { useHasVoicePlugin } from '../../lib/plugins'
import styles from './ChatView.module.css'
import { barClass } from './composerBar'
import type { useDictation } from './useDictation'

/** The composer's mic. Dictation runs in the voice engine, which only a voice plugin brings, so
 * the button is absent until one is enabled. */
export function DictationButton({ dictation }: { dictation: ReturnType<typeof useDictation> }) {
  const t = useT()
  const voiceOn = useHasVoicePlugin()
  if (!voiceOn) return null
  const listening = dictation.phase === 'recording'
  const busy = dictation.phase === 'starting' || dictation.phase === 'transcribing'
  return (
    <button
      type="button"
      className={`${styles.pill} ${barClass(undefined, 2)} ${listening ? styles.micLive : ''}`}
      style={listening ? ({ '--mic-level': dictation.level } as CSSProperties) : undefined}
      disabled={busy}
      onClick={() => void (listening ? dictation.stop() : dictation.start())}
      title={listening ? t('chatMode.voice.stop') : t('chatMode.voice.start')}
      aria-label={listening ? t('chatMode.voice.stop') : t('chatMode.voice.start')}
      aria-pressed={listening}
    >
      {busy ? (
        <Loader2 size={14} className={styles.micSpin} />
      ) : listening ? (
        <Square size={11} />
      ) : (
        <Mic size={14} />
      )}
    </button>
  )
}
