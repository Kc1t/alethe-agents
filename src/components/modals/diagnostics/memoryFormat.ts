export function formatMb(value: number): string {
  if (!Number.isFinite(value)) return '-'
  return `${value.toFixed(value >= 100 ? 0 : 1)} MB`
}
