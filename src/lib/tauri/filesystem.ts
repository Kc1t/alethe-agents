import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type DirectoryEntry = {
  name: string
  path: string
  is_dir: boolean
  size: number | null
}

export async function listDirectory(path: string): Promise<DirectoryEntry[]> {
  return invoke<DirectoryEntry[]>('list_directory', { path })
}

export type BrowseDirectoryEntry = {
  name: string
  path: string
  isDir: boolean
  sizeBytes: number | null
}

export type DirectoryListing = {
  currentPath: string
  parentPath: string | null
  homePath: string
  systemRoots: string[]
  entries: BrowseDirectoryEntry[]
}

export async function browseDirectory(path: string): Promise<DirectoryListing> {
  return invoke<DirectoryListing>('browse_directory', { path })
}

/** The home folder, or `null` when the platform reports none. */
export async function homeDirectory(): Promise<string | null> {
  return invoke<string | null>('home_directory')
}

export async function readTextFile(path: string): Promise<string> {
  return invoke<string>('read_text_file', { path })
}

/** Where a relative terminal path really is, also searching the repository's other worktrees. */
export async function findRelativePath(cwd: string, path: string): Promise<string | null> {
  return invoke<string | null>('find_relative_path', { cwd, path })
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await invoke('write_text_file', { path, content })
}

export async function writeProjectMarker(projectDir: string, content: string): Promise<void> {
  await invoke('write_project_marker', { projectDir, content })
}

export async function readProjectMarker(projectDir: string): Promise<string | null> {
  return invoke<string | null>('read_project_marker', { projectDir })
}

export async function renameFilesystemEntry(path: string, newName: string): Promise<string> {
  return invoke<string>('rename_filesystem_entry', { path, newName })
}

export async function deleteFilesystemEntry(path: string): Promise<void> {
  await invoke('delete_filesystem_entry', { path })
}

export async function ensureTodoTemplate(directory: string): Promise<string> {
  return invoke<string>('ensure_todo_template', { directory })
}

export type DemoProject = { dir: string; page: string }

/** The sample project in `~/Alethe/demo`. The texts are only used the first time it is created. */
export async function createDemoProject(page: string, welcome: string): Promise<DemoProject> {
  return invoke<DemoProject>('create_demo_project', { page, welcome })
}

export async function watchFile(path: string): Promise<void> {
  await invoke('watch_file', { path })
}

export async function unwatchFile(path: string): Promise<void> {
  await invoke('unwatch_file', { path })
}

export function listenFileChanged(handler: (path: string) => void): Promise<UnlistenFn> {
  return listen<{ path: string }>('md://changed', (event) => handler(event.payload.path))
}

export async function openDataFolder(): Promise<void> {
  await invoke('open_data_folder')
}

export async function openSpawnLog(): Promise<void> {
  await invoke('open_spawn_log')
}

export async function openInFileExplorer(path: string): Promise<void> {
  await invoke('open_in_file_explorer', { path })
}

export async function openInVscode(path: string): Promise<void> {
  await invoke('open_in_vscode', { path })
}

export async function openInBrowser(target: string): Promise<void> {
  await invoke('open_in_browser', { target })
}

export async function openLogsFolder(): Promise<void> {
  await invoke('open_logs_folder')
}

export async function exportLogs(targetPath: string): Promise<void> {
  await invoke('export_logs', { targetPath })
}

export async function writeClipboardText(text: string): Promise<void> {
  await invoke('write_clipboard_text', { text })
}

export async function readClipboardText(): Promise<string> {
  return invoke<string>('read_clipboard_text')
}

export type ClipboardPayload =
  | { kind: 'text'; text: string }
  | { kind: 'paths'; paths: string[] }
  | { kind: 'image'; path: string }
  | { kind: 'empty' }

export async function readClipboardPayload(): Promise<ClipboardPayload> {
  return invoke<ClipboardPayload>('read_clipboard_payload')
}
