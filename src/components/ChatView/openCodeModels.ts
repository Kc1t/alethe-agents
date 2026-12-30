import { createElement } from 'react'

import { modelLabel } from '../../lib/chat/chatStream'
import { comboModel, isCombo, isPaused, pausedUntil } from '../../lib/chat/freewayCombo'
import type { TFunction } from '../../lib/i18n'
import { pluginIcon } from '../../lib/plugins/icons'
import type { ChatModelInfo, FreewayStatus } from '../../lib/tauri'
import { ModelIcon } from '../icons/ModelIcon'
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

/** One group for each provider, with its models under it. */
function byProvider(
  models: ChatModelInfo[],
  detail: string,
  toLine: (model: ChatModelInfo) => MenuOption = toOption,
): MenuSection[] {
  const groups = new Map<string, MenuOption[]>()
  for (const model of models) {
    const provider = model.id.split('/')[0]
    groups.set(provider, [...(groups.get(provider) ?? []), toLine(model)])
  }
  return [...groups].map(([provider, options]) => ({
    heading: provider.replace(/-/g, ' '),
    detail,
    icon: createElement(ModelIcon, { name: provider, size: 13 }),
    options,
  }))
}

/** OpenCode mixes its own models, the combos, the free and the paid ones; the menu does not. */
export function openCodeSections(
  t: TFunction,
  openCodeModels: ChatModelInfo[] | null,
  freeway: FreewayStatus | null,
  current: string,
): MenuSection[] {
  /** The model picked in the panel. */
  const picked = freeway?.model
  const models = (openCodeModels ?? []).filter(({ id }) => !isCombo(id))
  // What is in use is there also while OpenCode does not list it
  for (const id of [current, picked]) {
    if (id && !isCombo(id) && !models.some((model) => model.id === id)) {
      models.push({ id, name: modelLabel(id) })
    }
  }
  const known = new Set(freeway?.state?.models.map(({ ref }) => ref))
  const isFree = ({ id }: ChatModelInfo) => id === picked || known.has(id) || FREE_ID.test(id)
  const builtIn = models.filter(({ id }) => isBuiltIn(id))
  const others = models.filter(({ id }) => !isBuiltIn(id))
  const free = others.filter(isFree)
  const official = byProvider(
    others.filter((model) => !isFree(model)),
    t('chatMode.model.official'),
  )
  if (!freeway) {
    const start = {
      value: isCombo(current) ? current : '',
      label: t('chatMode.model.opencodeDefault'),
      description: t('chatMode.model.opencodeDefaultHint'),
    }
    const groups = [
      ...official,
      ...byProvider(builtIn, t('chatMode.model.builtIn')),
      ...byProvider(free, t('chatMode.model.free')),
    ]
    return [{ heading: t('chatMode.model.heading'), options: [start] }, ...withFew(groups, current)]
  }

  const { start, others: combos } = freewayOptions(t, freeway, current)
  const order = freeway.combos.find(({ id }) => id === freeway.active)?.order ?? []
  const rank = ({ id }: ChatModelInfo) => {
    if (id === picked) return -1
    if (isPaused(freeway, id)) return order.length + 1
    return order.includes(id) ? order.indexOf(id) : order.length
  }
  const inOrder = (group: ChatModelInfo[], detail: string) =>
    byProvider(
      group.sort((a, b) => rank(a) - rank(b)),
      detail,
      // The panel's line stands for the model picked there
      (model) => (model.id === picked ? start : toOption(model)),
    )
  const groups = [
    ...inOrder(builtIn, t('chatMode.model.builtIn')),
    ...inOrder(free, t('chatMode.model.freeway')),
    ...official,
  ]
  const comboGroup = {
    heading: t('chatMode.model.freeway'),
    detail: t('chatMode.model.combos'),
    icon: createElement(pluginIcon('road'), { size: 13 }),
    options: picked ? combos : [start, ...combos],
  }
  return [...(comboGroup.options.length > 0 ? [comboGroup] : []), ...withFew(groups, current)]
}
