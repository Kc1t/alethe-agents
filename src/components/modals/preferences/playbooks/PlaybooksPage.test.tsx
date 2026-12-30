import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  readScopedStorage,
  removeScopedStorage,
  writeScopedStorage,
} from '../../../../lib/storageNamespace'
import {
  orchestratorPlaybooks,
  orchestratorProviderCatalog,
  orchestratorResetPlaybooks,
  orchestratorSavePlaybooks,
} from '../../../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { PlaybooksPage } from './PlaybooksPage'

vi.mock('../../../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../../../lib/tauri')>()),
  orchestratorPlaybooks: vi.fn(),
  orchestratorProviderCatalog: vi.fn(),
  orchestratorSavePlaybooks: vi.fn(),
  orchestratorResetPlaybooks: vi.fn(),
  getClaudeUsage: vi.fn(async () => {
    throw new Error('off')
  }),
}))

const BUNDLED = readFileSync(
  resolve(__dirname, '../../../../../src-tauri/assets/skills/alethe/playbooks.yaml'),
  'utf8',
)
const PATH = 'C:/Users/me/AppData/Roaming/Alethe/alethe-playbooks.yaml'

beforeEach(() => {
  vi.clearAllMocks()
  removeScopedStorage('playbooks.layout')
  writeScopedStorage('playbooks.mode', 'advanced')
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  vi.mocked(orchestratorPlaybooks).mockResolvedValue({ text: BUNDLED, path: PATH, custom: false })
  vi.mocked(orchestratorProviderCatalog).mockResolvedValue(null)
  vi.mocked(orchestratorSavePlaybooks).mockImplementation(async (text) => ({
    text,
    path: PATH,
    custom: true,
  }))
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON: () => ({}),
  })
  Element.prototype.setPointerCapture = vi.fn()
})

afterEach(() => vi.restoreAllMocks())

describe('PlaybooksPage', { timeout: 20_000 }, () => {
  it('draws the first playbook and lists every playbook, preset and provider', async () => {
    render(<PlaybooksPage />)

    expect(
      await screen.findByRole('application', { name: 'Flow of the selected playbook' }),
    ).toBeTruthy()
    expect(screen.getAllByText('Complete').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Review gate/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Balanced/ })).toBeTruthy()
    expect(screen.getByText('Narrow task?')).toBeTruthy()
    expect(
      screen.getByText('The skill plans with its bundled playbooks. Saving writes your own copy.'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
  })

  it('opens on the playbook Orchestration asked for', async () => {
    render(<PlaybooksPage initialPlaybook="review-gate" />)

    const reviewGate = await screen.findByRole('button', { name: /Review gate/ })
    expect(reviewGate.getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('button', { name: /^Complete/ }).getAttribute('aria-current')).toBe(
      'false',
    )
  })

  it('edits a phase from the flow and saves the playbooks file', async () => {
    const { container } = render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    const build = container.querySelector('[data-node="phase:build"]') as Element
    fireEvent.pointerDown(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(build, { clientX: 10, clientY: 10, pointerId: 1 })

    const role = await screen.findByRole('textbox', { name: 'Role' })
    fireEvent.change(role, { target: { value: 'implementer' } })

    expect(screen.getByTitle('Unsaved changes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(orchestratorSavePlaybooks).toHaveBeenCalledTimes(1))
    const saved = vi.mocked(orchestratorSavePlaybooks).mock.calls[0][0]
    expect(saved).toContain('role: implementer')
    expect(saved).not.toMatch(/^routing:/m)
    await waitFor(() => expect(screen.getByText('The skill plans with your copy.')).toBeTruthy())
  })

  it('opens in simple mode with the same canvas and a short settings panel', async () => {
    removeScopedStorage('playbooks.mode')
    const { container } = render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    expect(screen.getByRole('radio', { name: 'Simple' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('button', { name: /Balanced/ })).toBeNull()
    expect(screen.getByText('How much to spend')).toBeTruthy()

    const build = container.querySelector('[data-node="phase:build"]') as Element
    fireEvent.pointerDown(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.click(await screen.findByRole('radio', { name: 'strong' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(orchestratorSavePlaybooks).toHaveBeenCalledTimes(1))
    const saved = vi.mocked(orchestratorSavePlaybooks).mock.calls[0][0]
    expect(saved).toMatch(/id: build\n\s+role: builder\n\s+tier: strong/)
    expect(readScopedStorage('playbooks.mode')).toBeNull()
  })

  it('adds a block, refuses to save while it is loose, and deletes it', async () => {
    render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: 'Model price' }))
    expect((await screen.findAllByText('model over $5/1M input')).length).toBeGreaterThan(0)
    expect(screen.getByText('Problems to fix before saving: 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    expect(
      screen.getAllByText('Not connected to the flow, so it is left out.').length,
    ).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Delete decision' }))
    expect(screen.queryByText('model over $5/1M input')).toBeNull()
    expect(screen.queryByText('Problems to fix before saving: 1')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
  })

  it('starts a new playbook from a lead step to the result', async () => {
    render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: 'New playbook' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(orchestratorSavePlaybooks).toHaveBeenCalledTimes(1))
    const saved = vi.mocked(orchestratorSavePlaybooks).mock.calls[0][0]
    expect(saved).toContain(
      '  custom-1:\n    name: "New playbook"\n    phases:\n      - { id: plan, role: planner, who: lead, tier: strong, then: done }',
    )
  })

  it('changes a rule for every role on the active profile only', async () => {
    render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: /savings/ }))
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make Savings the active profile' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit rules for every role' }))
    const threshold = screen.getByRole('spinbutton', { name: 'Tokens low at %' })
    fireEvent.change(threshold, { target: { value: '60' } })
    fireEvent.blur(threshold)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(orchestratorSavePlaybooks).toHaveBeenCalledTimes(1))
    const saved = vi.mocked(orchestratorSavePlaybooks).mock.calls[0][0]
    expect(saved).toContain('profile: savings')
    expect(saved).toContain('quota: { criticalThreshold: 60, stopAt: 90 }')
    expect(saved).toMatch(/quota:\n {2}criticalThreshold: 80/)
  })

  it('previews a profile without editing the file', async () => {
    render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: /aggressive/ }))
    expect(screen.queryByTitle('Unsaved changes')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
  })

  it('refuses a custom model name the skill would reject', async () => {
    const { container } = render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    const build = container.querySelector('[data-node="phase:build"]') as Element
    fireEvent.pointerDown(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.click((await screen.findAllByRole('button', { name: 'Model' }))[0])
    fireEvent.change(screen.getByRole('textbox', { name: 'Model' }), {
      target: { value: '4o mini' },
    })
    fireEvent.click(screen.getByRole('option', { name: 'Use “4o mini”' }))

    expect(screen.getByRole('alert').textContent).toContain('“4o mini” is not a valid model name')
    expect(screen.queryByTitle('Unsaved changes')).toBeNull()
  })

  it('points at the playbook that blocks saving', async () => {
    render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: 'Model price' }))
    fireEvent.click(screen.getByRole('button', { name: /Review gate/ }))
    expect(screen.getByText('Problems in:')).toBeTruthy()
    expect(screen.getAllByTitle('Has problems to fix')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Complete' }))
    expect(screen.getByText('Problems to fix before saving: 1')).toBeTruthy()
  })

  it('shows the app routing read-only with a way to its settings', async () => {
    const openOrchestration = vi.fn()
    render(<PlaybooksPage onOpenOrchestration={openOrchestration} />)
    await screen.findByText('Narrow task?')

    fireEvent.click(screen.getByRole('button', { name: /Balanced/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Orchestration settings' }))
    expect(openOrchestration).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
  })

  it('resets a broken file to the bundled playbooks', async () => {
    vi.mocked(orchestratorPlaybooks).mockResolvedValueOnce({
      text: 'a: [',
      path: PATH,
      custom: true,
    })
    vi.mocked(orchestratorResetPlaybooks).mockResolvedValueOnce({
      text: BUNDLED,
      path: PATH,
      custom: true,
    })
    render(<PlaybooksPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to bundled playbooks' }))
    fireEvent.click(screen.getByRole('button', { name: 'Replace with bundled' }))

    await waitFor(() => expect(orchestratorResetPlaybooks).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Narrow task?')).toBeTruthy()
  })

  it('keeps a dragged layout only once it is saved', async () => {
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerId: number
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init)
          this.pointerId = init.pointerId ?? 0
        }
      },
    )
    const { container } = render(<PlaybooksPage />)
    await screen.findByText('Narrow task?')

    const build = container.querySelector('[data-node="phase:build"]') as Element
    fireEvent.pointerDown(build, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(build, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(build, { clientX: 60, clientY: 40, pointerId: 1 })
    expect(readScopedStorage('playbooks.layout')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(orchestratorSavePlaybooks).not.toHaveBeenCalled()
    expect(readScopedStorage('playbooks.layout')).toContain('phase:build')
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    vi.unstubAllGlobals()
  })

  it('says why the file could not be read', async () => {
    vi.mocked(orchestratorPlaybooks).mockResolvedValue({ text: 'a: [', path: PATH, custom: true })
    render(<PlaybooksPage />)
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not read the playbooks: line 1:',
    )
  })

  it('shows built-in opencode/copilot, adapter promptFlag/denyArgs, and model efforts', async () => {
    const yaml = `version: 1
providers: [opencode, copilot, kiro]
models:
  kiro:
    - { id: kiro-fast, efforts: [low, medium] }
    - { id: kiro-none, efforts: [] }
adapters:
  copilot:
    command: copilot
    promptFlag: "-p"
  kiro:
    command: kiro-cli
    args: [chat]
    promptTransport: argument
    outputFormat: text
    modelFlag: "--model"
    effortFlag: "--effort"
    promptFlag: "-p"
    denyArgs: ["--deny-tool", "shell({command})"]
    checked: "kiro-cli chat --help"
playbooks:
  direct:
    name: Direct
    phases:
      - { id: plan, role: planner, who: lead, tier: strong, then: done }
`
    vi.mocked(orchestratorPlaybooks).mockResolvedValue({ text: yaml, path: PATH, custom: true })
    const open = async (provider: string) => {
      const view = render(<PlaybooksPage />)
      await screen.findByRole('application', { name: 'Flow of the selected playbook' })
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${provider} \\d+$`) }))
      return view
    }

    let view = await open('Copilot')
    expect(await screen.findByText('Provider · built-in adapter')).toBeTruthy()
    expect(screen.queryByText('Prompt flag')).toBeNull()
    view.unmount()

    view = await open('OpenCode')
    expect(await screen.findByText('Provider · built-in adapter')).toBeTruthy()
    view.unmount()

    await open('Kiro')
    expect(await screen.findByText('Provider · custom adapter')).toBeTruthy()
    expect(screen.getByText('Prompt flag')).toBeTruthy()
    expect(screen.getByText('-p')).toBeTruthy()
    expect(screen.getByText('Deny args')).toBeTruthy()
    expect(screen.getByText('--deny-tool shell({command})')).toBeTruthy()
    expect(screen.getByText('efforts: low, medium')).toBeTruthy()
    expect(screen.getByText('efforts: none')).toBeTruthy()
  })

  it('ignores a hand-written promptFlag or denyArgs of the wrong type', async () => {
    const yaml = `version: 1
providers: [kiro]
adapters:
  kiro:
    command: kiro-cli
    promptFlag: [-p]
    denyArgs: "--deny-tool"
playbooks:
  direct:
    name: Direct
    phases:
      - { id: plan, role: planner, who: lead, tier: strong, then: done }
`
    vi.mocked(orchestratorPlaybooks).mockResolvedValue({ text: yaml, path: PATH, custom: true })
    render(<PlaybooksPage />)
    await screen.findByRole('application', { name: 'Flow of the selected playbook' })
    fireEvent.click(screen.getByRole('button', { name: /^Kiro \d+$/ }))
    expect(await screen.findByText('Provider · custom adapter')).toBeTruthy()
    expect(screen.queryByText('Prompt flag')).toBeNull()
    expect(screen.queryByText('Deny args')).toBeNull()
  })

  const INSTALLED_PLAYBOOKS = `version: 1
providers: [acme]
playbooks:
  direct:
    name: Direct
    phases:
      - { id: plan, role: planner, who: lead, tier: strong, then: done }
`
  const installed = (formatVersion: number) => ({
    path: PATH,
    version: 25,
    text: JSON.stringify({
      formatVersion,
      providers: {
        acme: {
          label: 'Acme Cloud',
          cli: 'acme',
          adapter: 'built-in',
          readOnly: true,
          effort: false,
          reader: false,
          windows: [{ id: 'orbit', label: 'orbit', main: true }],
        },
      },
    }),
  })

  it('says a provider comes from the installed skill when Alethe does not know it', async () => {
    vi.mocked(orchestratorPlaybooks).mockResolvedValue({
      text: INSTALLED_PLAYBOOKS,
      path: PATH,
      custom: true,
    })
    vi.mocked(orchestratorProviderCatalog).mockResolvedValue(installed(1))
    render(<PlaybooksPage />)

    fireEvent.click(await screen.findByRole('button', { name: /^Acme Cloud \d+$/ }))
    expect(await screen.findByText(/comes from the installed skill/)).toBeTruthy()
  })

  it.each([
    ['is invalid', () => Promise.resolve(installed(2))],
    ['cannot be read', () => Promise.reject(new Error('unknown command'))],
  ])('falls back to the bundled catalog when the installed one %s', async (_, answer) => {
    vi.mocked(orchestratorPlaybooks).mockResolvedValue({
      text: INSTALLED_PLAYBOOKS.replace('[acme]', '[claude, acme]'),
      path: PATH,
      custom: true,
    })
    vi.mocked(orchestratorProviderCatalog).mockImplementation(answer)
    render(<PlaybooksPage />)

    await screen.findByRole('application', { name: 'Flow of the selected playbook' })
    expect(screen.queryByRole('button', { name: /^Acme Cloud \d+$/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Claude \d+$/ })).toBeTruthy()
  })
})
