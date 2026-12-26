import { FolderInput, FolderOpen, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { pickDirectory } from '../../../../lib/platform/dialog'
import { refreshLocalPlugins } from '../../../../lib/plugins'
import {
  openInFileExplorer,
  pluginImportDir,
  pluginInstall,
  type PluginManifest,
  pluginsDir,
} from '../../../../lib/tauri'
import { useUiStore } from '../../../../stores/uiStore'
import { Button } from '../../../ui/Button'
import { FieldLabel } from '../../../ui/Field'
import { SettingsSection } from '../primitives'
import styles from './PluginInstallSection.module.css'

export function PluginInstallSection() {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const [folder, setFolder] = useState<string | null>(null)
  const [manifestInput, setManifestInput] = useState('')
  const [installing, setInstalling] = useState(false)

  useEffect(() => {
    void pluginsDir()
      .then(setFolder)
      .catch(() => setFolder(null))
  }, [])

  const handleImport = async () => {
    setInstalling(true)
    try {
      const source = await pickDirectory()
      if (!source) return
      const manifest = await pluginImportDir(source)
      await refreshLocalPlugins()
      pushToast({ title: t('prefs.pluginsImportSuccess', { name: manifest.name }), body: '' })
    } catch (error) {
      pushToast({ title: t('prefs.pluginsImportError', { error: String(error) }), body: '' })
    } finally {
      setInstalling(false)
    }
  }

  const handleInstall = async () => {
    const raw = manifestInput.trim()
    if (!raw) return
    setInstalling(true)
    try {
      const manifest = JSON.parse(raw) as PluginManifest
      if (!manifest.id || !manifest.name || !manifest.version || !manifest.kind) {
        pushToast({ title: t('prefs.pluginsInstallInvalid'), body: '' })
        return
      }
      await pluginInstall(manifest)
      await refreshLocalPlugins()
      setManifestInput('')
      pushToast({ title: t('prefs.pluginsInstallSuccess'), body: '' })
    } catch (error) {
      pushToast({ title: t('prefs.pluginsInstallError', { error: String(error) }), body: '' })
    } finally {
      setInstalling(false)
    }
  }

  const handleOpenFolder = async () => {
    if (!folder) return
    try {
      await openInFileExplorer(folder)
    } catch (error) {
      pushToast({ title: t('prefs.pluginsOpenFolderError'), body: String(error) })
    }
  }

  return (
    <SettingsSection
      id="plugins-install"
      title={t('prefs.pluginsInstallTitle')}
      description={t('prefs.pluginsInstallDesc')}
    >
      {folder ? (
        <div className={styles.folderRow}>
          <span className={styles.folderPath} title={folder}>
            {folder}
          </span>
          <Button size="sm" type="button" onClick={() => void refreshLocalPlugins()}>
            <RefreshCw size={13} />
            {t('prefs.pluginsRescan')}
          </Button>
          <Button size="sm" type="button" onClick={() => void handleOpenFolder()}>
            <FolderOpen size={13} />
            {t('prefs.pluginsOpenFolder')}
          </Button>
        </div>
      ) : null}

      <div className={styles.importRow}>
        <Button size="sm" type="button" disabled={installing} onClick={() => void handleImport()}>
          <FolderInput size={13} />
          {t('prefs.pluginsImport')}
        </Button>
        <span className={styles.hint}>{t('prefs.pluginsImportHint')}</span>
      </div>

      <details className={styles.advanced}>
        <summary className={styles.advancedSummary}>{t('prefs.pluginsManifestAdvanced')}</summary>
        <div className={styles.installForm}>
          <FieldLabel htmlFor="plugin-manifest">{t('prefs.pluginsManifestLabel')}</FieldLabel>
          <textarea
            id="plugin-manifest"
            className={styles.manifestInput}
            value={manifestInput}
            onChange={(event) => setManifestInput(event.target.value)}
            placeholder={t('prefs.pluginsManifestPlaceholder')}
            spellCheck={false}
          />
          <div className={styles.installActions}>
            <Button
              size="sm"
              type="button"
              disabled={installing || !manifestInput.trim()}
              onClick={() => void handleInstall()}
            >
              {t('prefs.pluginsInstallButton')}
            </Button>
          </div>
        </div>
      </details>
    </SettingsSection>
  )
}
