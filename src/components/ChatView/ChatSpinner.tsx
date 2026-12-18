import { DotmCircular2 } from '../ui/DotmCircular2'

type ChatSpinnerProps = {
  size?: number
  className?: string
}

export function ChatSpinner({ size = 13, className }: ChatSpinnerProps) {
  return (
    <DotmCircular2
      size={size}
      dotSize={2}
      cellPadding={1}
      speed={1.2}
      bloom
      className={className}
    />
  )
}
