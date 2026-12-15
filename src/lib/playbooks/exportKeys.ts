export const TOP_KEYS = [
  'version',
  'goal',
  'setup',
  'principles',
  'providers',
  'models',
  'adapters',
  'routes',
  'tiers',
  'quota',
  'budget',
  'profile',
  'profiles',
  'pickOrder',
  'playbooks',
  'routing',
  'sources',
  'passive',
]

export function ordered(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  keys.forEach((k) => {
    if (obj[k] !== undefined && obj[k] !== null) out[k] = obj[k]
  })
  Object.keys(obj).forEach((k) => {
    if (!(k in out) && obj[k] !== undefined && obj[k] !== null) out[k] = obj[k]
  })
  return out
}
