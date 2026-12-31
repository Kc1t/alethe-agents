import { GRID_RESIZING_ATTRIBUTE } from '../../lib/layout/gridLayout'

export function isDividerDragging(container: HTMLElement): boolean {
  if (container.closest(`[${GRID_RESIZING_ATTRIBUTE}]`)) return true
  for (
    let group = container.closest('[data-group]');
    group;
    group = group.parentElement?.closest('[data-group]') ?? null
  ) {
    if (group.querySelector(':scope > [data-separator="active"]')) return true
  }
  return false
}
