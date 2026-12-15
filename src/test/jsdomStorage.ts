/** Window storage areas that jsdom implements and Node 25+ also defines as globals. */
const STORAGE_KEYS = ['localStorage', 'sessionStorage'] as const

type JsdomGlobal = { jsdom?: { window: Pick<Window, (typeof STORAGE_KEYS)[number]> } }

/**
 * Node 25+ ships its own Web Storage globals, and without `--localstorage-file` its `localStorage`
 * is `undefined`. Vitest's jsdom environment leaves that global in place of jsdom's, so every test
 * that touches storage fails with "Cannot read properties of undefined". Point both globals back at
 * jsdom's storage. On Node 24 and earlier they already are, and this changes nothing.
 */
export function restoreJsdomStorage(): void {
  const dom = (globalThis as typeof globalThis & JsdomGlobal).jsdom
  if (!dom) return
  for (const key of STORAGE_KEYS) {
    const storage = dom.window[key]
    if (globalThis[key] === storage) continue
    Object.defineProperty(globalThis, key, { value: storage, configurable: true, writable: true })
  }
}
