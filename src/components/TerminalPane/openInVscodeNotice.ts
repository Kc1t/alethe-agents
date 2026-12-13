import { messageOf } from '../../lib/errors'
import { getLocale, translate } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'

/** Tells the user VS Code did not open, with the reason, instead of failing silently. */
export function notifyOpenInVscodeFailed(error: unknown): void {
  console.error('open vscode failed', error)
  useUiStore.getState().pushToast({
    title: translate(getLocale(), 'ui.terminal.openInVscodeFailed'),
    body: messageOf(error),
  })
}
