import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { McpStep } from '../onboarding/McpStep'

/**
 * The onboarding MCP step for installs that already finished onboarding — `onboardingDone`
 * is a plain boolean, so a new step is invisible to them.
 */
export function McpIntroModal() {
  const t = useT()
  const open = useUiStore((state) => state.openModal === 'mcpIntro')
  const closeModal = useUiStore((state) => state.closeModal)
  const openModal = useUiStore((state) => state.openModal_)
  const setPreferences = useProjectsStore((state) => state.setPreferences)

  if (!open) return null

  const dismiss = () => {
    setPreferences({ mcpOnboardingSeen: true })
    closeModal()
  }

  return (
    <Modal
      open={open}
      onClose={dismiss}
      title={t('mcp.introTitle')}
      width={640}
      footer={
        <>
          <Button type="button" onClick={dismiss}>
            {t('mcp.introLater')}
          </Button>
          <Button
            variant="primary"
            type="button"
            onClick={() => {
              setPreferences({ mcpOnboardingSeen: true })
              openModal('mcpManager')
            }}
          >
            {t('mcp.introOpen')}
          </Button>
        </>
      }
    >
      <McpStep />
    </Modal>
  )
}
