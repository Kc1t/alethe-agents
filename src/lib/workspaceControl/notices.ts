import { useProjectsStore } from '../../stores/projectsStore'
import { type MessageKey, translate } from '../i18n'
import { notifyWorkspaceControl } from '../platform/notifications'
import type { Project, SubTab, Terminal } from '../types'
import { folderOf, titleOf } from './snapshot'

type Place = { project: Project; terminal: Terminal; tab: SubTab }

/** The person hears about everything an agent does to their projects and terminals. */
function announce(title: MessageKey, body: string, agent?: string): Promise<void> {
  const locale = useProjectsStore.getState().preferences.language
  return notifyWorkspaceControl(translate(locale, title), body, agent)
}

function nameOf({ project, terminal, tab }: Place): Promise<string> {
  return titleOf(terminal, tab, folderOf(project, terminal, tab))
}

export function announceProject(folder: string): Promise<void> {
  return announce('workspaceControl.project', folder)
}

export async function announceTerminal(
  title: 'workspaceControl.opened' | 'workspaceControl.prompted' | 'workspaceControl.resumed',
  place: Place,
): Promise<void> {
  await announce(title, `${place.project.name} · ${await nameOf(place)}`, place.tab.type)
}

export async function announceSuspended(places: Place[]): Promise<void> {
  const names = await Promise.all(places.map(nameOf))
  await announce('workspaceControl.suspended', names.join(', '))
}
