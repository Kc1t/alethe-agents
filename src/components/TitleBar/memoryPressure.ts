const MEMORY_PRESSURE_MB = { critical: 256, high: 512, medium: 1024, low: 2048 } as const

export type MemoryPressure = keyof typeof MEMORY_PRESSURE_MB | 'normal'

export function memoryPressure(availableMb: number | undefined): MemoryPressure {
  if (availableMb === undefined) return 'normal'
  if (availableMb < MEMORY_PRESSURE_MB.critical) return 'critical'
  if (availableMb < MEMORY_PRESSURE_MB.high) return 'high'
  if (availableMb < MEMORY_PRESSURE_MB.medium) return 'medium'
  if (availableMb < MEMORY_PRESSURE_MB.low) return 'low'
  return 'normal'
}
