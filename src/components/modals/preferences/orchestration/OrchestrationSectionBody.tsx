import type { ReactElement } from 'react'

import { RoutingSection } from '../RoutingSection'
import type { OrchestrationSectionId } from './orchestration.constants'
import { RolesSettings } from './RolesSettings'
import { StrategySettings } from './StrategySettings'
import { WorkersSettings } from './WorkersSettings'

type Props = {
  id: OrchestrationSectionId
  onOpenPlaybooks?: () => void
}

export function OrchestrationSectionBody({ id, onOpenPlaybooks }: Props): ReactElement {
  switch (id) {
    case 'workers':
      return <WorkersSettings />
    case 'strategy':
      return <StrategySettings onOpenPlaybooks={onOpenPlaybooks} />
    case 'roles':
      return <RolesSettings />
    case 'routing':
      return <RoutingSection />
  }
}
