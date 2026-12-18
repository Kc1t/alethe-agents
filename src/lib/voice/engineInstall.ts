import { useUiStore } from '../../stores/uiStore'
import { getLocale, type MessageKey, translate } from '../i18n'
import { onVoiceEngineInstall, type VoiceEngineInstall } from '../tauri/voiceEngine'

type Toast = { title: string; body: string }

/**
 * Turns install progress into toasts: one when the download starts, one when it ends. Returns the
 * next value of `announced`, which is true while a download has been announced and not finished.
 */
export function installToast(
  progress: VoiceEngineInstall,
  announced: boolean,
  tr: (key: MessageKey, params?: Record<string, string>) => string,
): { toast: Toast | null; announced: boolean } {
  switch (progress.phase) {
    case 'downloading':
      if (announced) return { toast: null, announced }
      return {
        toast: {
          title: tr('voiceEngine.downloadingTitle'),
          body: tr('voiceEngine.downloadingBody'),
        },
        announced: true,
      }
    case 'ready':
      // An engine that was already installed reports ready without downloading: stay quiet then.
      if (!announced) return { toast: null, announced }
      return {
        toast: { title: tr('voiceEngine.readyTitle'), body: tr('voiceEngine.readyBody') },
        announced: false,
      }
    case 'failed':
      return {
        toast: {
          title: tr('voiceEngine.failedTitle'),
          body: tr('voiceEngine.failedBody', { error: progress.error }),
        },
        announced: false,
      }
  }
}

/** Shows the voice engine download in the main window. Call once at startup. */
export function watchVoiceEngineInstall(): void {
  let announced = false
  void onVoiceEngineInstall((progress) => {
    const locale = getLocale()
    const next = installToast(progress, announced, (key, params) => translate(locale, key, params))
    announced = next.announced
    if (next.toast) useUiStore.getState().pushToast(next.toast)
  }).catch(() => undefined)
}
