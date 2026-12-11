export type Tone = 'idle' | 'on' | 'warn' | 'danger' | 'border' | 'selected'

export const trunc = (text: string, n: number) =>
  text.length > n ? `${text.slice(0, n - 1)}…` : text
