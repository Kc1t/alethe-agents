import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_PREFERENCES, type Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { SetupWalkthrough } from './SetupWalkthrough'

beforeEach(() => {
  useProjectsStore.setState({
    projects: [{ id: 'p1' } as Project],
    preferences: {
      ...DEFAULT_PREFERENCES,
      setupWalkthrough: { project: false, appearance: false },
      setupWalkthroughHidden: false,
    },
  })
})

describe('SetupWalkthrough', () => {
  it('marks the finished step done and keeps the next one open', () => {
    render(<SetupWalkthrough />)
    screen.getByText('1/2')
    screen.getByText('1 left · takes a minute')
    screen.getByText('Done')
    screen.getByText('Theme and interface density.')
    expect(screen.queryByText('A folder becomes a project with terminals and history.')).toBeNull()
  })

  it('hides itself from the close button', () => {
    const { container } = render(<SetupWalkthrough />)
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(useProjectsStore.getState().preferences.setupWalkthroughHidden).toBe(true)
    expect(container).toBeEmptyDOMElement()
  })
})
