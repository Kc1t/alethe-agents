import type { PluginManifest } from '../../lib/tauri'

export const COMPUTERS_MANIFEST: PluginManifest = {
  id: 'alethe.computers',
  name: 'Computers',
  version: '1.0.0',
  kind: 'ui',
  apiVersion: 1,
  description: 'Links your computers so agents on one can work on the others. Starts off.',
  capabilities: ['ui.sidebarTab', 'ui.command', 'ui.modal', 'ui.overlay', 'listen:computers-*'],
  // At startup, not on reveal: the other computers call this one while no screen is open.
  activation: ['onStartupFinished'],
  contributes: {
    views: [
      {
        id: 'computers',
        container: 'rightSidebar',
        title: 'Computers',
        titleKey: 'computers.title',
        panelTitleKey: 'computers.title',
        icon: 'monitor',
        order: 20,
      },
    ],
    commands: [
      {
        id: 'computers.open',
        title: 'Open Computers',
        titleKey: 'computers.open',
        icon: 'monitor',
        keywords: 'computers link pc mac computadores vincular computador ligar 电脑 链接',
      },
    ],
  },
  spec: {},
}

export const COMPUTERS_VIEW_ID = 'computers'
export const COMPUTERS_COMMAND_ID = 'computers.open'
export const COMPUTERS_MODAL_ID = 'computers.main'
export const COMPUTERS_OVERLAY_ID = 'computers.request'
