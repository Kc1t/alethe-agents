import { EditorView } from '@codemirror/view'
import { render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CODE_EDITOR_ATTRIBUTE, isInsideCodeEditor } from '../../lib/keyboard/focusTargets'
import { CodeEditor } from '.'

async function mount(ui: Parameters<typeof render>[0]) {
  const result = render(ui)
  const content = await waitFor(() => {
    const element = result.container.querySelector<HTMLElement>('.cm-content')
    if (!element) throw new Error('editor not mounted yet')
    return element
  })
  const view = EditorView.findFromDOM(content)
  if (!view) throw new Error('no editor view')
  return { ...result, content, view }
}

describe('CodeEditor', () => {
  it('shows the value with line numbers and an accessible name', async () => {
    const { container, content } = await mount(
      <CodeEditor value={'const a = 1\nconst b = 2'} path="a.ts" ariaLabel="Edit a.ts" />,
    )
    expect(content.getAttribute('aria-label')).toBe('Edit a.ts')
    expect(content.textContent).toContain('const a = 1')
    expect(container.querySelector('.cm-lineNumbers')).not.toBeNull()
  })

  it('reports edits and saves on Ctrl+S', async () => {
    const onChange = vi.fn()
    const onSave = vi.fn()
    const { content, view } = await mount(
      <CodeEditor value="A=1" path=".env" ariaLabel="env" onChange={onChange} onSave={onSave} />,
    )
    view.dispatch({ changes: { from: 3, insert: '2' } })
    expect(onChange).toHaveBeenLastCalledWith('A=12')
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('replaces the document when the value changes from outside', async () => {
    const { rerender, view } = await mount(<CodeEditor value="one" path="x.txt" ariaLabel="x" />)
    rerender(<CodeEditor value="two" path="x.txt" ariaLabel="x" />)
    expect(view.state.doc.toString()).toBe('two')
  })

  it('cannot be edited when read-only', async () => {
    const { content, view } = await mount(
      <CodeEditor value="fixed" path="x.rs" ariaLabel="x" readOnly />,
    )
    expect(content.getAttribute('contenteditable')).toBe('false')
    expect(view.state.readOnly).toBe(true)
  })

  it('marks its root so app shortcuts leave editing keys to it', async () => {
    const { container, content } = await mount(<CodeEditor value="x" path="x.ts" ariaLabel="x" />)
    expect(container.querySelector(`[${CODE_EDITOR_ATTRIBUTE}]`)).not.toBeNull()
    expect(isInsideCodeEditor(content)).toBe(true)
    expect(isInsideCodeEditor(document.body)).toBe(false)
  })
})
