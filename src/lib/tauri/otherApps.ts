import { invoke } from '@tauri-apps/api/core'

export type OtherApp = 'orca' | 't3' | 'maestri'

export type FoundProject = { name: string; path: string }

export type OtherAppSettings = {
  appearance: 'system' | 'dark' | 'light' | null
  terminalTheme: string | null
  terminalFont: string | null
  defaultAgent: string | null
  customShortcuts: number
}

export type AppSetup = { app: OtherApp; projects: FoundProject[]; settings: OtherAppSettings }

export async function scanOtherApps(): Promise<AppSetup[]> {
  return invoke<AppSetup[]>('scan_other_apps')
}
