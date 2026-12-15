import '@testing-library/jest-dom/vitest'

import { loadLocale } from '../lib/i18n/dictionaries'
import { restoreJsdomStorage } from './jsdomStorage'

restoreJsdomStorage()

// Tests translate into every locale synchronously; the app loads non-English catalogues on demand.
await Promise.all([loadLocale('pt-BR'), loadLocale('zh-CN')])
