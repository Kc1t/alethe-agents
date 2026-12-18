import { invoke } from '@tauri-apps/api/core'

/**
 * Launchers found this session, by CLI command. Every terminal boot used to ask the backend again;
 * a launcher that was found is now trusted until `refreshCliLauncher` re-reads it or a spawn that
 * relied on it fails (`forgetCliLauncher`). A miss is never kept, so a CLI installed outside the
 * app is still picked up by the next boot. Holding the promise also folds concurrent boots of the
 * same CLI into one lookup.
 */
const launchers = new Map<string, Promise<string | null>>()

/** Uncached lookup of the launcher the backend would start for this CLI. */
export async function findCliLauncher(agent: string): Promise<string | null> {
  return invoke<string | null>('find_cli_launcher', { agent })
}

/** `findCliLauncher`, answered from this session's cache when the CLI was already found. */
export function cachedCliLauncher(agent: string): Promise<string | null> {
  const known = launchers.get(agent)
  if (known) return known
  const lookup = findCliLauncher(agent).then(
    (found) => {
      if (!found && launchers.get(agent) === lookup) launchers.delete(agent)
      return found
    },
    (error: unknown) => {
      if (launchers.get(agent) === lookup) launchers.delete(agent)
      throw error
    },
  )
  launchers.set(agent, lookup)
  return lookup
}

/** Drops a cached launcher, so the next boot asks the backend again. */
export function forgetCliLauncher(agent: string): void {
  launchers.delete(agent)
}

/**
 * Same lookup as `findCliLauncher`, but re-reads the machine's environment first. An installer
 * that puts its CLI on PATH only reaches processes started afterwards, so this is what an install
 * screen asks to see a CLI that landed while the app was already running. Its answer replaces the
 * cached one.
 */
export async function refreshCliLauncher(command: string): Promise<string | null> {
  launchers.delete(command)
  const found = await invoke<string | null>('refresh_cli_launcher', { command })
  if (found) launchers.set(command, Promise.resolve(found))
  else launchers.delete(command)
  return found
}
