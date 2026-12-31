import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ChatApproval } from '../../lib/types'
import { ApprovalCard } from './ApprovalCard'

const approval: ChatApproval = {
  requestId: 1,
  agent: 'opencode',
  tool: 'alethe_alethe_delegate',
  detail: 'Two tasks',
  input: {},
}

describe('ApprovalCard', () => {
  it('names a tool of Alethe the way the conversation does', () => {
    render(<ApprovalCard approval={approval} waiting={0} cwd="/repo" onAnswer={vi.fn()} />)
    const card = screen.getByRole('alertdialog')
    expect(card.textContent).toContain('Alethe delegate')
    expect(card.textContent).not.toContain('alethe_alethe')
  })

  it('leaves the name of any other tool as it is', () => {
    const bash = { ...approval, agent: 'claude' as const, tool: 'Bash', detail: 'ls' }
    render(<ApprovalCard approval={bash} waiting={0} cwd="/repo" onAnswer={vi.fn()} />)
    expect(screen.getByRole('alertdialog').textContent).toContain('Bash')
  })
})
