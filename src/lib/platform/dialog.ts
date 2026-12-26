import { confirm, type DialogFilter, open, save } from '@tauri-apps/plugin-dialog'

import { useUiStore } from '../../stores/uiStore'
import { getLocale, translate } from '../i18n'

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export type ConfirmActionOptions = {
  title?: string
  kind?: 'info' | 'warning' | 'error'
  confirmLabel?: string
  cancelLabel?: string
}

let confirmationOpen = false

async function askForConfirmation(
  message: string,
  options: ConfirmActionOptions,
): Promise<boolean> {
  // eslint-disable-next-line no-restricted-properties -- a plain browser has no native dialog
  if (!isTauriEnv()) return window.confirm(message)
  const locale = getLocale()
  return confirm(message, {
    title: options.title ?? translate(locale, 'common.confirm'),
    kind: options.kind ?? 'warning',
    okLabel: options.confirmLabel ?? translate(locale, 'common.confirm'),
    cancelLabel: options.cancelLabel ?? translate(locale, 'common.cancel'),
  })
}

/**
 * Asks before an action and resolves to true only when the user accepts. Always await it: Tauri
 * replaces `window.confirm` with an async stub, so testing that result lets the action through.
 * An error, or a second request while a question is open (a double click), counts as "no".
 */
export async function confirmAction(
  message: string,
  options: ConfirmActionOptions = {},
): Promise<boolean> {
  if (confirmationOpen) return false
  confirmationOpen = true
  try {
    return (await askForConfirmation(message, options)) === true
  } catch (error) {
    console.error('[dialog] could not ask for confirmation:', error)
    return false
  } finally {
    confirmationOpen = false
  }
}

export type FsBrowserCallback = (path: string | null) => void

let pendingFsResolver: FsBrowserCallback | null = null

export function resolvePendingFsBrowser(path: string | null) {
  if (pendingFsResolver) {
    pendingFsResolver(path)
    pendingFsResolver = null
  }
}

export async function pickDirectory(opts?: { defaultPath?: string }): Promise<string | null> {
  if (!isTauriEnv()) {
    return new Promise<string | null>((resolve) => {
      pendingFsResolver = resolve
      useUiStore.getState().openModal_('fsBrowser', {
        mode: 'folder',
        defaultPath: opts?.defaultPath,
      })
    })
  }
  const result = await open({
    directory: true,
    multiple: false,
    defaultPath: opts?.defaultPath,
  })
  if (typeof result === 'string') return result
  return null
}

export async function pickFile(opts?: {
  title?: string
  filters?: DialogFilter[]
  defaultPath?: string
}): Promise<string | null> {
  if (!isTauriEnv()) {
    return new Promise<string | null>((resolve) => {
      pendingFsResolver = resolve
      useUiStore.getState().openModal_('fsBrowser', {
        mode: 'file',
        title: opts?.title,
        defaultPath: opts?.defaultPath,
      })
    })
  }
  const result = await open({
    directory: false,
    multiple: false,
    title: opts?.title,
    filters: opts?.filters,
    defaultPath: opts?.defaultPath,
  })
  if (typeof result === 'string') return result
  return null
}

export async function saveFile(opts: {
  title?: string
  defaultPath?: string
  filters?: DialogFilter[]
}): Promise<string | null> {
  if (!isTauriEnv()) {
    return new Promise<string | null>((resolve) => {
      pendingFsResolver = resolve
      useUiStore.getState().openModal_('fsBrowser', {
        mode: 'file',
        title: opts.title,
        defaultPath: opts.defaultPath,
      })
    })
  }
  const result = await save({
    title: opts.title,
    defaultPath: opts.defaultPath,
    filters: opts.filters,
  })
  return result ?? null
}
