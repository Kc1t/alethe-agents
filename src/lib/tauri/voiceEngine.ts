import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/** Must match `INSTALL_EVENT` in voice_engine/install.rs. */
export const VOICE_ENGINE_INSTALL_EVENT = 'voice-engine://install'

/** Progress of the one-time voice engine download, emitted by the backend. */
export type VoiceEngineInstall =
  | { phase: 'downloading'; received: number; total: number | null }
  | { phase: 'ready' }
  | { phase: 'failed'; error: string }

export const onVoiceEngineInstall = (
  handler: (progress: VoiceEngineInstall) => void,
): Promise<UnlistenFn> =>
  listen<VoiceEngineInstall>(VOICE_ENGINE_INSTALL_EVENT, (event) => handler(event.payload))
