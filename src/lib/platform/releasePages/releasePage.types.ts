import type { MessageKey } from '../../i18n'
import type { AgentType } from '../../types'

/** What a button of the page does in the app. */
export type ReleaseAction = 'orchestrate' | 'orchestrationSettings' | 'sourceControl' | 'sample'

export type ReleasePicture = { name: string; alt: MessageKey; beside?: boolean }

/** One subject of a version. Texts take `**bold**` and `` `code` ``. */
export type ReleasePart = {
  id: string
  title: MessageKey
  agents?: AgentType[]
  text?: MessageKey[]
  /** Short items, in two columns when there is room. */
  list?: MessageKey[]
  picture?: ReleasePicture
  actions?: { label: MessageKey; action: ReleaseAction }[]
}

export type ReleasePage = { lead: MessageKey; parts: ReleasePart[] }
