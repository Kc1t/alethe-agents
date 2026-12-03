type Listener = () => void

const listeners = new Set<Listener>()

export function onPlaybooksChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyPlaybooksChanged(): void {
  listeners.forEach((listener) => listener())
}
