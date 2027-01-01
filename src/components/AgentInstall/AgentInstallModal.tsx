import { Download, ExternalLink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { useAgentInstall, useAgentOperationBusy } from '../../hooks/useAgentInstall'
import {
  installDocsUrl,
  type InstallMethod,
  installMethodsFor,
  type InstallToolchain,
  needsNodeToolchain,
  NODE_DOWNLOAD_URL,
  nodeInstallMethods,
  saysAgentInUse,
  stripInstallLogAnsi,
  wslInstallMethodsFor,
} from '../../lib/agents/agentInstall'
import { useT } from '../../lib/i18n'
import { wslTargetFor } from '../../lib/platform/wsl'
import { openInBrowser, probeInstallToolchain } from '../../lib/tauri'
import type { AgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import styles from './agentActions.module.css'

type Props = {
  agent: AgentType
  label: string
  open: boolean
  onClose: () => void
  onInstalled?: () => void
  /** The agent is there already and gets a newer version. */
  isUpdate?: boolean
  nested?: boolean
  cwd?: string | null
}

const METHOD_LABEL_KEY = {
  native: 'agentInstall.method.native',
  npm: 'agentInstall.method.npm',
  winget: 'agentInstall.method.winget',
  scoop: 'agentInstall.method.scoop',
  choco: 'agentInstall.method.choco',
} as const

const INSTALL_KEYS = {
  title: 'agentInstall.installTitle',
  choose: 'agentInstall.chooseMethod',
  run: 'agentInstall.install',
  failed: 'agentInstall.failed',
} as const

const UPDATE_KEYS = {
  title: 'agentInstall.updateTitle',
  choose: 'agentInstall.chooseUpdateMethod',
  run: 'onboarding.agentUpdateAction',
  failed: 'agentInstall.updateFailed',
} as const

export function AgentInstallModal({
  agent,
  label,
  open,
  onClose,
  onInstalled,
  isUpdate = false,
  nested,
  cwd,
}: Props) {
  const t = useT()
  const keys = isUpdate ? UPDATE_KEYS : INSTALL_KEYS
  const [toolchain, setToolchain] = useState<InstallToolchain | null>(null)
  const [probing, setProbing] = useState(true)
  const [chosenId, setChosenId] = useState<InstallMethod['id'] | null>(null)
  const wslEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.wsl)
  const wslTarget = wslTargetFor(cwd, wslEnabled)
  const { status, log, shadowConflict, install, reset } = useAgentInstall(agent, agent, { cwd })
  const nodeInstall = useAgentInstall(agent, 'node-toolchain')
  const busyAgent = useAgentOperationBusy()
  const notifiedRef = useRef(false)

  const probe = () => {
    setProbing(true)
    return probeInstallToolchain()
      .then((result) => setToolchain(result))
      .catch(() => undefined)
      .finally(() => setProbing(false))
  }

  useEffect(() => {
    if (!open) return
    reset()
    void probe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    // Cleared here and not on open, when the last run still counts as a success for one render.
    if (status !== 'success') {
      notifiedRef.current = false
      return
    }
    if (notifiedRef.current) return
    notifiedRef.current = true
    onClose()
    onInstalled?.()
  }, [status, onClose, onInstalled])

  // Node just landed, so the agent's npm method is viable now.
  useEffect(() => {
    if (nodeInstall.status !== 'success') return
    void probe()
  }, [nodeInstall.status])

  const methods = wslTarget ? wslInstallMethodsFor(agent) : installMethodsFor(agent, toolchain)
  const chosen = methods.find((method) => method.id === chosenId) ?? methods[0]
  const docsUrl = installDocsUrl(agent)
  const running = status === 'running'
  const nodeRunning = nodeInstall.status === 'running'
  // Only one install may run app-wide, so each button is disabled while the lock belongs to anyone
  // else — otherwise it stays enabled and silently does nothing when clicked.
  const blockedByOther = (key: string) => busyAgent !== null && busyAgent !== key
  const blocked = blockedByOther(agent)
  const missingNode =
    !wslTarget && !probing && methods.length === 0 && needsNodeToolchain(agent, toolchain)
  const nodeMethod = missingNode ? nodeInstallMethods(toolchain)[0] : undefined
  const cleanLog = stripInstallLogAnsi(log)
  const nodeLog = stripInstallLogAnsi(nodeInstall.log)

  // Closing kills a running installer: one stuck on a prompt the read-only log cannot answer would
  // otherwise hold this modal and the app-wide install lock until the app restarts.
  const cancel = () => {
    if (running) reset()
    if (nodeRunning) nodeInstall.reset()
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={cancel}
      title={t(keys.title, { agent: label })}
      width={480}
      nested={nested}
      footer={
        <>
          <Button type="button" onClick={cancel}>
            {t('agentInstall.cancel')}
          </Button>
          {chosen ? (
            <Button
              variant="primary"
              type="button"
              className={styles.runBtn}
              disabled={running || blocked}
              onClick={() => void install(chosen)}
            >
              <Download size={13} />
              {running ? t('agentInstall.installing') : t(keys.run)}
            </Button>
          ) : null}
        </>
      }
    >
      {probing ? <p className={styles.modalText}>{t('agentInstall.probing')}</p> : null}

      {!probing && methods.length > 0 ? (
        <>
          <p className={styles.modalText}>
            {wslTarget
              ? t('agentInstall.chooseMethodWsl', { agent: label, distro: wslTarget.distro })
              : t(keys.choose, { agent: label })}
          </p>
          <div className={styles.methodList}>
            {methods.map((method) => (
              <label
                key={method.id}
                className={`${styles.method} ${chosen?.id === method.id ? styles.methodActive : ''}`}
              >
                <input
                  type="radio"
                  name={`install-method-${agent}`}
                  checked={chosen?.id === method.id}
                  disabled={running}
                  onChange={() => setChosenId(method.id)}
                />
                <span className={styles.methodBody}>
                  <b>{t(METHOD_LABEL_KEY[method.id])}</b>
                  <code>{method.command}</code>
                </span>
              </label>
            ))}
          </div>
        </>
      ) : null}

      {missingNode ? (
        <div className={styles.toolchain}>
          <p className={styles.modalText}>{t('agentInstall.needsNode')}</p>
          <div className={styles.row}>
            {nodeMethod ? (
              <button
                type="button"
                className={styles.installBtn}
                disabled={nodeRunning || blockedByOther('node-toolchain')}
                onClick={() => void nodeInstall.install(nodeMethod)}
              >
                <Download size={13} />
                {nodeRunning ? t('agentInstall.installing') : t('agentInstall.installNode')}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => void openInBrowser(NODE_DOWNLOAD_URL).catch(() => undefined)}
            >
              <ExternalLink size={13} /> {t('agentInstall.downloadNode')}
            </button>
          </div>
          {nodeMethod ? <div className={styles.command}>{nodeMethod.command}</div> : null}
          {nodeLog.trim() ? <pre className={styles.log}>{nodeLog}</pre> : null}
        </div>
      ) : null}

      {!probing && methods.length === 0 && !missingNode ? (
        <p className={styles.modalText}>
          {wslTarget
            ? t('agentInstall.noMethodWsl', { distro: wslTarget.distro })
            : t('agentInstall.noMethod')}
        </p>
      ) : null}

      {status === 'failed' ? (
        <p className={`${styles.modalText} ${styles.statusFailed}`}>
          {shadowConflict
            ? t('agentInstall.updateFailedShadowed', { agent: label, path: shadowConflict.path })
            : saysAgentInUse(cleanLog)
              ? t('agentInstall.inUse', { agent: label })
              : t(keys.failed)}
        </p>
      ) : null}

      {cleanLog.trim() ? <pre className={styles.log}>{cleanLog}</pre> : null}

      {docsUrl ? (
        <button
          type="button"
          className={styles.docsLink}
          onClick={() => void openInBrowser(docsUrl).catch(() => undefined)}
        >
          <ExternalLink size={12} /> {t('agentInstall.docs')}
        </button>
      ) : null}
    </Modal>
  )
}
