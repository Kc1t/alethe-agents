import { invoke } from '@tauri-apps/api/core'

/** The folder as it can be listed, or why it cannot be. */
export type TrustedFolderChoice =
  { kind: 'allowed'; value: string } | { kind: 'refused'; value: 'tooBroad' | 'wsl' }

export async function trustedFolderChoice(folder: string): Promise<TrustedFolderChoice> {
  return invoke<TrustedFolderChoice>('trusted_folder_choice', { folder })
}

/** Whether a Codex opened in `folder` starts without asking whether the person trusts it. */
export async function codexTrustsFolder(
  folder: string,
  trustedFolders: string[],
): Promise<boolean> {
  return invoke<boolean>('codex_trusts_folder', { folder, trustedFolders })
}
