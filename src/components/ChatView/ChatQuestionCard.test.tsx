import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ChatApproval, ChatQuestion } from '../../lib/types'
import { ChatQuestionCard } from './ChatQuestionCard'

const question = (id: string, header: string, labels: string[]): ChatQuestion => ({
  id,
  header,
  question: `${header}?`,
  options: labels.map((label) => ({ label, description: `${label} details` })),
  multiSelect: false,
  allowOther: true,
})

const approval = (questions: ChatQuestion[]): ChatApproval => ({
  requestId: 'r1',
  agent: 'claude',
  tool: 'AskUserQuestion',
  detail: '',
  input: {},
  questions,
})

describe('ChatQuestionCard', () => {
  it('sends a single question as soon as an option is picked', () => {
    const onAnswer = vi.fn()
    render(
      <ChatQuestionCard
        approval={approval([question('q1', 'Where', ['Here', 'There'])])}
        waiting={0}
        onAnswer={onAnswer}
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: /There/ }))
    expect(onAnswer).toHaveBeenCalledWith({ decision: 'allow', answers: { q1: ['There'] } })
  })

  it('pages through several questions with number keys and sends from the review', () => {
    const onAnswer = vi.fn()
    render(
      <ChatQuestionCard
        approval={approval([
          question('q1', 'Where', ['Here', 'There']),
          question('q2', 'Fields', ['Email', 'Phone']),
        ])}
        waiting={0}
        onAnswer={onAnswer}
      />,
    )
    const card = screen.getByRole('dialog')
    expect(screen.getByText('Where?')).toBeTruthy()
    fireEvent.keyDown(card, { key: '2' })
    expect(screen.getByText('Fields?')).toBeTruthy()
    fireEvent.keyDown(card, { key: '1' })
    expect(screen.getByText('There')).toBeTruthy()
    expect(screen.getByText('Email')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
    expect(onAnswer).toHaveBeenCalledWith({
      decision: 'allow',
      answers: { q1: ['There'], q2: ['Email'] },
    })
  })

  it('leaves focus where it was when a question arrives', () => {
    const elsewhere = document.createElement('input')
    document.body.appendChild(elsewhere)
    elsewhere.focus()
    render(
      <ChatQuestionCard
        approval={approval([question('q1', 'Where', ['Here', 'There'])])}
        waiting={0}
        onAnswer={vi.fn()}
      />,
    )
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
})
