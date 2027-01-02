import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { GitTab } from './GitTabs'

beforeEach(() => {
  useProjectsStore.setState({ projects: [] })
})

describe('GitTab', () => {
  it('previews the changes list and offers a new project when none is open', () => {
    render(<GitTab projectId={null} cwd={null} ptyId={null} terminalName={null} />)
    screen.getByRole('heading', { name: 'No project open' })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
    expect(useUiStore.getState().openModal).toBe('newProject')
  })
})
