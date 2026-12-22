import { create } from 'zustand'

import { turnOnForLinkedComputers } from '../../lib/remote/linkedRemoteControl'
import {
  answerLink,
  askToLink,
  cancelLink,
  confirmLinkCode,
  connectLinkedComputer,
  type LinkDesk,
  linkDesk,
  type LinkedComputer,
  linkedComputers,
  linkedComputersStatus,
  type LinkedComputerStatus,
  removeLinkedComputer,
  setLinkDeskOpen,
} from '../../lib/tauri'
import { linkErrorText } from './computers.text'

type ComputersState = {
  desk: LinkDesk | null
  computers: LinkedComputer[]
  statuses: Record<string, LinkedComputerStatus>
  /** The computer being called, until both show the number. */
  asking: string | null
  isBusy: boolean
  error: string | null
  refresh: () => Promise<void>
  refreshDesk: () => Promise<void>
  setOpen: (open: boolean) => void
  ask: (id: string) => Promise<void>
  confirm: () => Promise<void>
  cancel: () => Promise<void>
  answer: (accept: boolean) => Promise<void>
  remove: (id: string) => Promise<void>
  /** Links with a pasted link. Resolves to whether it worked. */
  connect: (link: string) => Promise<boolean>
  reset: () => void
}

const EMPTY = {
  desk: null,
  computers: [],
  statuses: {},
  asking: null,
  isBusy: false,
  error: null,
} satisfies Partial<ComputersState>

/** Opening and closing run in order, or a quick reopen could end up closed. */
let openings: Promise<unknown> = Promise.resolve()

export const useComputersStore = create<ComputersState>((set, get) => {
  /** Runs a change the person asked for, keeping why it failed. */
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    set({ isBusy: true, error: null })
    try {
      await change()
      return true
    } catch (failure) {
      set({ error: linkErrorText(failure) })
      return false
    } finally {
      set({ isBusy: false })
    }
  }

  return {
    ...EMPTY,

    refresh: async () => {
      try {
        const computers = await linkedComputers()
        set({ computers })
        if (computers.length === 0) return
        const answered = await linkedComputersStatus()
        set({ statuses: Object.fromEntries(answered.map((status) => [status.id, status])) })
      } catch {
        // The next refresh asks again; until then the last known state stays.
      }
    },

    refreshDesk: async () => {
      try {
        set({ desk: await linkDesk() })
      } catch {
        set({ desk: null })
      }
    },

    setOpen: (open) => {
      openings = openings
        .then(() => setLinkDeskOpen(open))
        .then((desk) => set({ desk }))
        .catch(() => undefined)
      if (!open) set({ error: null })
    },

    ask: async (id) => {
      set({ asking: id })
      await run(() => askToLink(id))
      set({ asking: null })
      await get().refreshDesk()
    },

    confirm: async () => {
      await run(confirmLinkCode)
    },

    cancel: async () => {
      await run(cancelLink)
    },

    answer: async (accept) => {
      await run(() => answerLink(accept))
    },

    remove: async (id) => {
      await run(() => removeLinkedComputer(id))
      await get().refresh()
    },

    connect: async (link) => {
      const linked = await run(() => connectLinkedComputer(link))
      if (!linked) return false
      void turnOnForLinkedComputers()
      await get().refresh()
      return true
    },

    reset: () => set(EMPTY),
  }
})
