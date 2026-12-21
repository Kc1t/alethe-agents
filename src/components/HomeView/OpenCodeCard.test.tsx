import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_PREFERENCES } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { OpenCodeCard } from './ProviderUsageCards'

beforeEach(() => {
  useProjectsStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'en' } })
  useUiStore.setState({ opencodeUsage: null })
})

describe('OpenCodeCard', () => {
  it('shows the OpenCode Go rolling, weekly and monthly limits', () => {
    const resets = new Date(Date.now() + 3 * 3_600_000).toISOString()
    useUiStore.setState({
      opencodeUsage: {
        status: 'ready',
        workspace: 'Personal',
        windows: [
          { label: 'rolling', used_percent: 12, limited: false, resets_at: resets },
          { label: 'weekly', used_percent: 3, limited: false, resets_at: resets },
          { label: 'monthly', used_percent: 34, limited: false, resets_at: resets },
        ],
      },
    })
    render(<OpenCodeCard />)

    expect(screen.getAllByText('5h').length).toBeGreaterThan(0)
    expect(screen.getByText('week')).toBeInTheDocument()
    expect(screen.getByText('month')).toBeInTheDocument()
    expect(screen.getByText('34%')).toBeInTheDocument()
    expect(screen.getByText('Personal')).toBeInTheDocument()
  })

  it('asks for an OpenCode account sign-in when the Go key alone gives no limits', () => {
    useUiStore.setState({ opencodeUsage: { status: 'no_auth', workspace: null, windows: [] } })
    render(<OpenCodeCard />)

    expect(screen.getByText('not signed in to an OpenCode account')).toBeInTheDocument()
    expect(screen.getByText(/opencode auth login/)).toBeInTheDocument()
  })

  it('says the workspace has no Go subscription instead of asking for a sign-in', () => {
    useUiStore.setState({ opencodeUsage: { status: 'no_go', workspace: 'Zen', windows: [] } })
    render(<OpenCodeCard />)

    expect(
      screen.getByText('the signed-in OpenCode workspace has no OpenCode Go subscription'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/opencode auth login/)).toBeNull()
  })

  it('shows a limited window as full', () => {
    const resets = new Date(Date.now() + 3_600_000).toISOString()
    useUiStore.setState({
      opencodeUsage: {
        status: 'ready',
        workspace: null,
        windows: [{ label: 'rolling', used_percent: 96, limited: true, resets_at: resets }],
      },
    })
    render(<OpenCodeCard />)

    expect(screen.getAllByText('100%').length).toBeGreaterThan(0)
  })
})
