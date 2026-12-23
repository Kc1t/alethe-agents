import { render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useT } from '../../lib/i18n'
import { inspectToolingManifest } from '../../lib/skills/toolingManifest'
import { EMPTY_PROJECTS_FILE, type ToolingManifest } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { ToolingManifestPanel } from '.'

vi.mock('../../lib/skills/toolingManifest', async (original) => ({
  ...(await original<typeof import('../../lib/skills/toolingManifest')>()),
  inspectToolingManifest: vi.fn(),
}))

const manifest = (): ToolingManifest => ({
  capturedAt: 1,
  mcpServers: [
    {
      agent: 'claude',
      sourceKind: 'user',
      name: 'figma',
      transport: { kind: 'http', url: 'https://mcp.figma.com/mcp', headers: [] },
      env: [],
      enabled: true,
      timeouts: { startupSecs: null, toolSecs: null },
      bearerTokenEnvVar: null,
    },
  ],
  skills: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  vi.mocked(inspectToolingManifest).mockResolvedValue({ mcp: [], skills: [] })
})

describe('useT', () => {
  it('returns the same function across renders', () => {
    const { result, rerender } = renderHook(() => useT())
    const first = result.current
    rerender()
    rerender()
    expect(result.current).toBe(first)
  })
})

describe('ToolingManifestPanel', () => {
  it('inspects once even when the parent passes a fresh manifest object every render', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <ToolingManifestPanel scope="global" repo={null} manifest={manifest()} onChange={onChange} />,
    )
    await waitFor(() => expect(inspectToolingManifest).toHaveBeenCalledTimes(1))
    for (let i = 0; i < 5; i += 1) {
      rerender(
        <ToolingManifestPanel
          scope="global"
          repo={null}
          manifest={manifest()}
          onChange={onChange}
        />,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(inspectToolingManifest).toHaveBeenCalledTimes(1)
  })

  it('shows a translated message instead of the raw backend error', async () => {
    vi.mocked(inspectToolingManifest).mockRejectedValue(new Error('mcp_scan:JoinError'))
    render(
      <ToolingManifestPanel scope="global" repo={null} manifest={manifest()} onChange={vi.fn()} />,
    )
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The operation failed.')
    expect(alert.textContent).not.toContain('JoinError')
  })
})
