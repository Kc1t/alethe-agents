import type { ReactElement } from 'react'

import { useT } from '../../../../lib/i18n'
import { CallableTools } from '../../../CallableTools'
import { RoutingSection } from '../RoutingSection'
import { AgentsSettings } from './AgentsSettings'
import type { OrchestrationSectionId } from './orchestration.constants'
import styles from './OrchestrationSectionBody.module.css'
import { RolesSettings } from './RolesSettings'
import { Disclosure } from './rowControls'
import { ShortcutsSettings } from './ShortcutsSettings'
import { StrategySettings } from './StrategySettings'
import { WorkersSettings } from './WorkersSettings'

type Props = {
  id: OrchestrationSectionId
  onOpenPlaybooks?: (playbook?: string) => void
}

function RoutingWithProfiles(): ReactElement {
  const t = useT()
  return (
    <>
      <RoutingSection />
      <Disclosure label={t('prefs.orchestrationProfiles')}>
        <div className={styles.profiles}>
          <p className={styles.profilesHint}>{t('prefs.orchestrationProfilesHint')}</p>
          <RolesSettings />
        </div>
      </Disclosure>
    </>
  )
}

export function OrchestrationSectionBody({ id, onOpenPlaybooks }: Props): ReactElement {
  switch (id) {
    case 'workers':
      return <WorkersSettings />
    case 'strategy':
      return <StrategySettings onOpenPlaybooks={onOpenPlaybooks} />
    case 'agents':
      return <AgentsSettings />
    case 'tools':
      return <CallableTools />
    case 'routing':
      return <RoutingWithProfiles />
    case 'shortcuts':
      return <ShortcutsSettings />
  }
}
