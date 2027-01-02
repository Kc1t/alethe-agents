import {
  type ReactElement,
  type RefObject,
  type SVGProps,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

type SketchTextProps = SVGProps<SVGTextElement> & { maxWidth: number; children: string }

function useFittedLength(
  ref: RefObject<SVGTextElement | null>,
  text: string,
  maxWidth: number,
): number | null {
  const [fitted, setFitted] = useState<number | null>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || typeof node.getComputedTextLength !== 'function') return
    node.removeAttribute('textLength')
    const natural = node.getComputedTextLength()
    setFitted(natural > maxWidth ? maxWidth : null)
  }, [ref, text, maxWidth])
  return fitted
}

// The hand-drawn font is wider than the boxes were drawn for, so long words are squeezed to fit.
export function SketchText({ maxWidth, children, ...props }: SketchTextProps): ReactElement {
  const ref = useRef<SVGTextElement>(null)
  const fitted = useFittedLength(ref, children, maxWidth)
  return (
    <text
      ref={ref}
      {...props}
      textLength={fitted ?? undefined}
      lengthAdjust={fitted ? 'spacingAndGlyphs' : undefined}
    >
      {children}
    </text>
  )
}
