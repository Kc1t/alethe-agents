import { useCallback, useEffect, useRef, useState } from 'react'

import {
  speechCaptureLevel,
  speechModelStates,
  speechPrepare,
  speechStartCapture,
  speechStopAndTranscribe,
  speechStopCapture,
} from '../../lib/tauri/speech'
import { useProjectsStore } from '../../stores/projectsStore'

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing'

export type DictationError = 'noModel' | 'failed'

const LEVEL_POLL_MS = 90

export function useDictation(onText: (text: string) => void) {
  const locale = useProjectsStore((s) => s.preferences.language) ?? null
  const [phase, setPhase] = useState<DictationPhase>('idle')
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<DictationError | null>(null)
  const modelRef = useRef<string | null>(null)
  const phaseRef = useRef<DictationPhase>('idle')
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const move = (next: DictationPhase) => {
    phaseRef.current = next
    setPhase(next)
  }

  useEffect(() => {
    if (phase !== 'recording') {
      setLevel(0)
      return
    }
    const timer = window.setInterval(() => {
      speechCaptureLevel()
        .then((value) => setLevel(Math.min(1, Math.max(0, value))))
        .catch(() => undefined)
    }, LEVEL_POLL_MS)
    return () => window.clearInterval(timer)
  }, [phase])

  const disposed = useRef(false)
  useEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
      if (phaseRef.current === 'recording') void speechStopCapture().catch(() => undefined)
    }
  }, [])

  const start = useCallback(async () => {
    if (phaseRef.current !== 'idle') return
    setError(null)
    move('starting')
    try {
      const states = await speechModelStates(locale)
      const model = states.find((state) => state.kind !== 'tts' && state.status === 'ready')
      if (!model) {
        setError('noModel')
        move('idle')
        return
      }
      modelRef.current = model.id
      await speechPrepare(model.id, locale)
      if (disposed.current) return
      await speechStartCapture()
      // The composer can unmount mid-start (first send swaps views); no one would stop the mic
      if (disposed.current) {
        void speechStopCapture().catch(() => undefined)
        return
      }
      move('recording')
    } catch (failure) {
      console.warn('[chat] dictation did not start', failure)
      setError('failed')
      move('idle')
    }
  }, [locale])

  const stop = useCallback(async () => {
    const model = modelRef.current
    if (phaseRef.current !== 'recording' || !model) return
    move('transcribing')
    try {
      const text = (await speechStopAndTranscribe(model, locale)).trim()
      if (text) onTextRef.current(text)
    } catch (failure) {
      console.warn('[chat] dictation failed', failure)
      setError('failed')
    } finally {
      move('idle')
    }
  }, [locale])

  const cancel = useCallback(() => {
    if (phaseRef.current !== 'recording') return
    move('idle')
    void speechStopCapture().catch(() => undefined)
  }, [])

  return { phase, level, error, start, stop, cancel, clearError: () => setError(null) }
}
