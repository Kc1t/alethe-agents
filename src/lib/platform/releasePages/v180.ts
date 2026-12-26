import type { ReleasePage } from './releasePage.types'

export const V180_PAGE: ReleasePage = {
  lead: 'whatsNew.v180.lead',
  parts: [
    {
      id: 'split',
      title: 'whatsNew.v180.split.title',
      text: ['whatsNew.v180.split.text1', 'whatsNew.v180.split.text2', 'whatsNew.v180.split.text3'],
      picture: { name: 'split', alt: 'whatsNew.v180.split.alt' },
      actions: [
        { label: 'whatsNew.v180.split.try', action: 'orchestrate' },
        { label: 'whatsNew.v180.split.settings', action: 'orchestrationSettings' },
      ],
    },
    {
      id: 'team',
      title: 'whatsNew.v180.team.title',
      agents: ['claude', 'codex', 'opencode', 'antigravity'],
      text: ['whatsNew.v180.team.text1'],
    },
    {
      id: 'git',
      title: 'whatsNew.v180.git.title',
      text: ['whatsNew.v180.git.text1', 'whatsNew.v180.git.text2', 'whatsNew.v180.git.text3'],
      picture: { name: 'git', alt: 'whatsNew.v180.git.alt', beside: true },
      actions: [{ label: 'whatsNew.v180.git.open', action: 'sourceControl' }],
    },
    {
      id: 'resume',
      title: 'whatsNew.v180.resume.title',
      text: ['whatsNew.v180.resume.text1'],
      picture: { name: 'crash', alt: 'whatsNew.v180.resume.alt' },
    },
    {
      id: 'sample',
      title: 'whatsNew.v180.sample.title',
      text: ['whatsNew.v180.sample.text1'],
      picture: { name: 'sample', alt: 'whatsNew.v180.sample.alt' },
      actions: [{ label: 'whatsNew.v180.sample.open', action: 'sample' }],
    },
    {
      id: 'also',
      title: 'whatsNew.v180.also.title',
      list: [
        'whatsNew.v180.also.drag',
        'whatsNew.v180.also.rename',
        'whatsNew.v180.also.together',
        'whatsNew.v180.also.sendNow',
        'whatsNew.v180.also.outline',
        'whatsNew.v180.also.memory',
        'whatsNew.v180.also.openCode',
        'whatsNew.v180.also.backup',
      ],
    },
    {
      id: 'fixes',
      title: 'whatsNew.v180.fixes.title',
      list: [
        'whatsNew.v180.fixes.links',
        'whatsNew.v180.fixes.cancel',
        'whatsNew.v180.fixes.wsl',
        'whatsNew.v180.fixes.linux',
      ],
    },
  ],
}
