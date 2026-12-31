import { type ReactNode, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { usePlugins } from '../../../lib/plugins'
import {
  type CatalogInstall,
  installFromCatalog,
  turnOnInstalled,
  updateFromCatalog,
} from '../../../lib/plugins/catalogInstall'
import { useUiStore } from '../../../stores/uiStore'
import { PluginTrustModal, type TrustQuestion } from './PluginTrustModal'

type InstallTarget = Omit<TrustQuestion, 'step'>

export type CatalogInstaller = {
  /** The plugin being downloaded, so its button can say so. */
  installing: string | null
  /** Asks first about a plugin that is new here. An update goes ahead: it was accepted before. */
  install: (target: InstallTarget) => void
  /** The question. Render it once, next to the list. */
  dialog: ReactNode
}

/** Installs from the catalogue in one step, the same way in every list that offers it. */
export function useCatalogInstall(nested = false): CatalogInstaller {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const plugins = usePlugins()
  const [question, setQuestion] = useState<TrustQuestion | null>(null)
  const [installing, setInstalling] = useState<string | null>(null)

  const run = async (id: string, work: () => Promise<void>) => {
    setInstalling(id)
    try {
      await work()
    } catch (cause) {
      pushToast({ title: t('market.installFailed'), body: String(cause) })
    } finally {
      setInstalling(null)
    }
  }

  const settle = (target: InstallTarget, result: CatalogInstall) => {
    let body = t('market.installDoneBody')
    if (result.state === 'failed') {
      body = t('prefs.pluginsActivationError', { error: result.error })
    } else if (result.state === 'asksMore') {
      body = t('market.installAsksMore')
      setQuestion({ ...target, step: 'enable', capabilities: result.capabilities })
    }
    pushToast({ title: t('market.installDone', { name: target.name }), body })
  }

  const confirm = (accepted: TrustQuestion) =>
    void run(accepted.id, async () =>
      settle(
        accepted,
        accepted.step === 'install'
          ? await installFromCatalog(accepted.id, accepted.capabilities)
          : await turnOnInstalled(accepted.id),
      ),
    )

  const install = (target: InstallTarget) => {
    const current = plugins.find((entry) => entry.manifest.id === target.id)
    if (!current) {
      setQuestion({
        step: 'install',
        id: target.id,
        name: target.name,
        author: target.author,
        capabilities: target.capabilities,
      })
      return
    }
    void run(target.id, async () => {
      await updateFromCatalog(target.id)
      pushToast({
        title: t('market.updateDone', { name: target.name }),
        body: current.enabled ? t('market.updateDoneBody') : '',
      })
    })
  }

  return {
    installing,
    install,
    dialog: (
      <PluginTrustModal
        question={question}
        nested={nested}
        onConfirm={confirm}
        onClose={() => setQuestion(null)}
      />
    ),
  }
}
