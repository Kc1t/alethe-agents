import { create } from 'zustand'

export const ORCHESTRATION_CARD_ATTR = 'data-orchestration-card'

type OrchestrationCardState = {
  open: Readonly<Record<string, boolean>>
  toggle: (conversationId: string) => void
  reveal: (conversationId: string) => void
}

export const useOrchestrationCard = create<OrchestrationCardState>((set) => ({
  open: {},
  toggle: (conversationId) =>
    set((s) => ({ open: { ...s.open, [conversationId]: !s.open[conversationId] } })),
  reveal: (conversationId) => set((s) => ({ open: { ...s.open, [conversationId]: true } })),
}))
