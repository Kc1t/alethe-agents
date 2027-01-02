import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SketchText } from './SketchText'

function measureAs(width: number): void {
  Object.defineProperty(SVGElement.prototype, 'getComputedTextLength', {
    configurable: true,
    value: vi.fn(() => width),
  })
}

afterEach(() => {
  delete (SVGElement.prototype as { getComputedTextLength?: unknown }).getComputedTextLength
})

function renderText(maxWidth: number): SVGTextElement {
  const { container } = render(
    <svg>
      <SketchText maxWidth={maxWidth}>Escrever os testes</SketchText>
    </svg>,
  )
  return container.querySelector('text')!
}

describe('SketchText', () => {
  it('squeezes a word wider than its box into the room it has', () => {
    measureAs(180)
    const text = renderText(120)
    expect(text.getAttribute('textLength')).toBe('120')
    expect(text.getAttribute('lengthAdjust')).toBe('spacingAndGlyphs')
  })

  it('leaves a word that already fits as it is', () => {
    measureAs(90)
    const text = renderText(120)
    expect(text.hasAttribute('textLength')).toBe(false)
  })
})
