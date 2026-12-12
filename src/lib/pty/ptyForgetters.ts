type PtyForgetter = (ptyId: string) => void

const forgetters = new Set<PtyForgetter>()

export function onPtyForgotten(forget: PtyForgetter): () => void {
  forgetters.add(forget)
  return () => forgetters.delete(forget)
}

export function forgetPty(ptyId: string): void {
  for (const forget of forgetters) forget(ptyId)
}
