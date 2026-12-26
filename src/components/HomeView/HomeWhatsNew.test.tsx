import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { translate } from '../../lib/i18n'
import { CHANGELOG_RELEASES } from '../../lib/platform/changelogData'
import { HomeWhatsNew } from './HomeWhatsNew'

const latest = CHANGELOG_RELEASES[0]

describe('HomeWhatsNew', () => {
  it('shows the first notes of the latest release', () => {
    render(<HomeWhatsNew language="en" onOpenAll={() => {}} />)

    expect(screen.getByText(`v${latest.version}`)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(Math.min(latest.noteKeys.length, 4))
    expect(screen.getByText(translate('en', latest.noteKeys[0]))).toBeInTheDocument()
  })

  it('opens every release from the rest of the notes', () => {
    const onOpenAll = vi.fn()
    render(<HomeWhatsNew language="en" onOpenAll={onOpenAll} />)

    const hidden = latest.noteKeys.length - 4
    fireEvent.click(screen.getByRole('button', { name: `+${hidden} more in this release` }))

    expect(onOpenAll).toHaveBeenCalledOnce()
  })
})
