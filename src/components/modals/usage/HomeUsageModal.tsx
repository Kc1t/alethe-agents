import type { ReactElement } from 'react'

import { useT } from '../../../lib/i18n'
import { useUiStore } from '../../../stores/uiStore'
import { ActivityGraph } from '../../HomeView/ActivityGraph'
import { TimeAnalytics } from '../../HomeView/TimeAnalytics'
import { UsageStrip } from '../../HomeView/UsageStrip'
import { Modal } from '../../ui/Modal'
const USAGE_WIDTH = 800
export function HomeUsageModal(): ReactElement {
  const t = useT()
  const close = useUiStore((s) => s.closeModal)
  return (
    <Modal open onClose={close} title={t('home.usageTime')} width={USAGE_WIDTH}>
      <UsageStrip showActivity={false} />
      <ActivityGraph emptyMessage={t('home.analyticsEmpty')} />
      <TimeAnalytics />
    </Modal>
  )
}
