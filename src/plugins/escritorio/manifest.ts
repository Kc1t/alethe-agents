import type { PluginManifest } from '../../lib/tauri'

export const ESCRITORIO_MANIFEST: PluginManifest = {
  id: 'alethe.escritorio',
  name: 'Office',
  version: '0.1.0',
  kind: 'ui',
  apiVersion: 3,
  description:
    'An isometric office where every open agent and shell sits at a desk and acts out its state.',
  capabilities: [
    'ui.command',
    'ui.modal',
    'workspace.read',
    'workspace.control',
    'terminal.read',
    'terminal.write',
    'agent.observe',
  ],
  activation: ['onCommand:escritorio.open'],
  contributes: {
    commands: [
      {
        id: 'escritorio.open',
        title: 'Open office',
        titleKey: 'escritorio.command',
        icon: 'building',
        keywords: 'office escritorio agents desks overview 3d isometric',
      },
    ],
  },
  spec: {},
}

export const ESCRITORIO_MODAL_ID = 'escritorio.office'
