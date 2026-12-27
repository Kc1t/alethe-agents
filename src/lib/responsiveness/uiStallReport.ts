import type { UiStall } from './uiStallMonitor'

export type UiStallContext = {
  view: string
  tabKind: string | undefined
  tabCount: number
  busyChats: number
}

export function describeUiStall(stall: UiStall, context: UiStallContext): string {
  const cause = stall.flooding
    ? `flooding=${stall.flooding.label} chars_per_s=${Math.round(stall.flooding.charsPerSecond)}`
    : 'flooding=none'
  return [
    `ms=${stall.durationMs}`,
    cause,
    `view=${context.view}`,
    `tab=${context.tabKind ?? 'none'}`,
    `tabs=${context.tabCount}`,
    `busy_chats=${context.busyChats}`,
  ].join(' ')
}
