import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Banner, BannerButton } from '.'

afterEach(cleanup)

describe('Banner', () => {
  it('shows the title, the body and the actions', () => {
    const onInit = vi.fn()
    render(
      <Banner
        icon={<svg data-testid="icon" />}
        title="No git repository"
        actions={<BannerButton onClick={onInit}>Initialize</BannerButton>}
      >
        Worktrees need git.
      </Banner>,
    )
    expect(screen.getByText('No git repository').tagName).toBe('STRONG')
    expect(screen.getByText('Worktrees need git.')).toBeTruthy()
    expect(screen.getByTestId('icon')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Initialize' }))
    expect(onInit).toHaveBeenCalledOnce()
  })
})
