import { createContext } from 'react'
import { create } from 'zustand'

export type LightboxImage = { src: string; alt: string; owner: string; source: string }

export const useChatLightbox = create<{
  image: LightboxImage | null
  open: (image: LightboxImage) => void
  close: () => void
}>((set) => ({
  image: null,
  open: (image) => set({ image }),
  close: () => set({ image: null }),
}))

export type ChatMediaScope = {
  owner: string
  cwd: string
  /** The conversation's project, as a host for files the chat opens. */
  projectId: string | null
  /** The chat's workspace pane id; null for a chat in the standalone Chat view. */
  paneId: string | null
}

export const ChatMediaContext = createContext<ChatMediaScope>({
  owner: '',
  cwd: '',
  projectId: null,
  paneId: null,
})
