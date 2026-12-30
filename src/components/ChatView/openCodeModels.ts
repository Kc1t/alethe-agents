import { createElement } from 'react'

import { modelLabel } from '../../lib/chat/chatStream'
import { comboModel, isCombo, isPaused, pausedUntil } from '../../lib/chat/freewayCombo'
import type { TFunction } from '../../lib/i18n'
import { pluginIcon } from '../../lib/plugins/icons'
import type { ChatModelInfo, FreewayStatus } from '../../lib/tauri'
import { ChatAgentIcon } from './ChatAgentIcon'
import type { MenuOption, MenuSection } from './ComposerMenu'
import { formatClock } from './format'

/** The models OpenCode offers by itself, with nothing to set up. */
const BUILT_IN = 'opencode/'
/** What the id says while Freeway, which reads the prices, is off. */
const FREE_ID = /^nvidia\/|[-:/]free$/

/** How many single models the menu opens with. A combo goes on when one runs out of quota. */
const FEW = 3

const isBuiltIn = (id: string) => id.startsWith(BUILT_IN)
const toOption = ({ id, name }: ChatModelInfo) => ({ value: id, label: name, description: id })

/** The combos, and the line of a chat that picked nothing: it follows the choice in the panel. */
function freewayOptions(t: TFunction, freeway: FreewayStatus, current: string) {
  const { model, combos, active, state } = freeway
  const names = new Map(state?.models.map(({ ref, name }) => [ref, name]))
  const nameOf = (ref: string) => names.get(ref) ?? modelLabel(ref)
  /** With every model of a combo paused, OpenCode still names the one it would fail on. */
  const nowOn = (ref: string | null | undefined, order: string[] = []) => {
    if (!ref) return ''
    if (!isPaused(freeway, ref)) return t('chatMode.model.freewayNow', { model: nameOf(ref) })
    const ends = [ref, ...order].map((paused) => pausedUntil(freeway, paused)).filter(Boolean)
    return t('chatMode.model.freewayPaused', { time: formatClock(Math.min(...ends)) })
  }
  const chosen = combos.find(({ id }) => id === active)
  const others = combos
    // The panel's line already is the active one, and OpenCode hides a combo with nothing to use
    .filter(({ id }) => (model || id !== active) && state?.combos?.[id] !== null)
    .map(({ id, name, order }) => ({
      value: comboModel(id),
      label: name,
      description: nowOn(state?.combos?.[id], order),
    }))
  const startsOn = model ? (state?.effective ?? model) : chosen && state?.combos?.[chosen.id]
  // A chat on what the panel is on, or on a combo that is gone, is on the panel's line too.
  const isStart =
    current === model || (isCombo(current) && !others.some(({ value }) => value === current))
  const start: MenuOption = {
    value: isStart ? current : '',
    label: model ? nameOf(model) : (chosen?.name ?? t('chatMode.model.opencodeDefault')),
    description:
      model && startsOn === model && !isPaused(freeway, model)
        ? t('chatMode.model.freewayChosen')
        : nowOn(startsOn, chosen?.order),
  }
  return { start, others }
}

/** Picks the few models the menu opens with: the one in use, then the first ones. */
function withFew(sections: MenuSection[], current: string): MenuSection[] {
  const values = sections.flatMap(({ options }) => options.map(({ value }) => value))
  const inUse = values.filter((value) => value === current)
  const few = [...new Set([...inUse, ...values])].slice(0, FEW)
  return sections.map((section) => ({
    ...section,
    few: section.options.filter(({ value }) => few.includes(value)),
  }))
}

/** OpenCode mixes its own models, the combos, the free and the paid ones; the menu does not. */
export function openCodeSections(
  t: TFunction,
  openCodeModels: ChatModelInfo[] | null,
  freeway: FreewayStatus | null,
  current: string,
): MenuSection[] {
  const models = (openCodeModels ?? []).filter(({ id }) => !isCombo(id))
  if (current && !isCombo(current) && !models.some(({ id }) => id === current)) {
    models.push({ id: current, name: modelLabel(current) })
  }
  const known = new Set(freeway?.state?.models.map(({ ref }) => ref))
  const isFree = ({ id }: ChatModelInfo) => known.has(id) || FREE_ID.test(id)
  const builtIn = models.filter(({ id }) => isBuiltIn(id))
  const others = models.filter(({ id }) => !isBuiltIn(id))
  const free = others.filter(isFree)
  const openCode = {
    heading: t('chatMode.agent.opencode'),
    detail: t('chatMode.model.builtIn'),
    icon: createElement(ChatAgentIcon, { agent: 'opencode', size: 13 }),
  }
  const official = {
    heading: t('chatMode.model.official'),
    options: others.filter((model) => !isFree(model)).map(toOption),
  }
  if (!freeway) {
    const start = {
      value: isCombo(current) ? current : '',
      label: t('chatMode.model.opencodeDefault'),
      description: t('chatMode.model.opencodeDefaultHint'),
    }
    const groups = [
      official,
      { ...openCode, options: builtIn.map(toOption) },
      { heading: t('chatMode.model.free'), options: free.map(toOption) },
    ]
    return withContent([
      { heading: t('chatMode.model.heading'), options: [start] },
      ...withFew(groups, current),
    ])
  }

  const { model } = freeway
  const { start, others: combos } = freewayOptions(t, freeway, current)
  const order = freeway.combos.find(({ id }) => id === freeway.active)?.order ?? []
  const rank = (id: string) => {
    if (isPaused(freeway, id)) return order.length + 1
    return order.includes(id) ? order.indexOf(id) : order.length
  }
  /** The panel's line stands for the model picked there, first in the group that one is in. */
  const single = (group: ChatModelInfo[], hasStart: boolean) => [
    ...(hasStart ? [start] : []),
    ...group
      .filter(({ id }) => id !== model)
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map(toOption),
  ]
  const brand = {
    heading: t('chatMode.model.freeway'),
    icon: createElement(pluginIcon('road'), { size: 13 }),
  }
  const groups = [
    { ...openCode, options: single(builtIn, Boolean(model && isBuiltIn(model))) },
    {
      ...brand,
      detail: t('chatMode.model.free'),
      options: single(free, Boolean(model && !isBuiltIn(model))),
    },
    official,
  ]
  return withContent([
    {
      ...brand,
      detail: t('chatMode.model.combos'),
      options: model ? combos : [start, ...combos],
    },
    ...withFew(groups, current),
  ])
}

const withContent = (sections: MenuSection[]) =>
  sections.filter(({ options }) => options.length > 0)
