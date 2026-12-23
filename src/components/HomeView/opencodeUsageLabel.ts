import type { useT } from '../../lib/i18n'

export function opencodeWindowLabel(t: ReturnType<typeof useT>, label: string): string {
  if (label === 'rolling') return '5h'
  if (label === 'weekly') return t('widget.week')
  return t('widget.opencodeMonthly')
}
