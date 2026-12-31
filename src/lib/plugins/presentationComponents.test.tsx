import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useUiStore } from '../../stores/uiStore'
import { PluginModal } from './presentationComponents'

describe('PluginModal', () => {
  beforeEach(() => useUiStore.setState({ openModal: 'acme.details' }))

  it('is a dialog named after its title', () => {
    render(<PluginModal title="Details">body</PluginModal>)
    expect(screen.getByRole('dialog', { name: 'Details' })).toHaveTextContent('body')
  })

  it('closes with Escape, with nothing for the plugin to wire', () => {
    render(<PluginModal title="Details">body</PluginModal>)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(useUiStore.getState().openModal).toBeNull()
  })
})
