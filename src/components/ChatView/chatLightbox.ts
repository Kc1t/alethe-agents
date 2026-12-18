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

export const ChatMediaContext = createContext<{ owner: string; cwd: string }>({
  owner: '',
  cwd: '',
})
