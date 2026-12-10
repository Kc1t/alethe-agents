import type { Object3D } from 'three'

export function approach(current: number, target: number, rate: number, dt: number) {
  return current + (target - current) * Math.min(1, rate * dt)
}

function easeOutBack(x: number) {
  const c1 = 1.5
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

/**
 * Scales an object in with a soft overshoot and out with a quick shrink: the "pop" of furniture
 * arriving when the office levels up.
 */
export class Pop {
  private value = 0
  private target = 0
  private delay = 0

  constructor(
    readonly object: Object3D,
    private readonly baseScale = 1,
  ) {
    object.visible = false
    object.scale.setScalar(0)
  }

  get shown() {
    return this.target === 1
  }

  /** True once it has fully disappeared after `hide`. */
  get gone() {
    return this.target === 0 && this.value === 0
  }

  show(delay = 0, instant = false) {
    if (this.target === 1) return
    this.target = 1
    this.delay = delay
    if (instant) {
      this.value = 1
      this.delay = 0
    }
  }

  hide() {
    this.target = 0
    this.delay = 0
  }

  update(dt: number) {
    if (this.delay > 0) {
      this.delay -= dt
      return
    }
    const speed = this.target === 1 ? 1.9 : 3.2
    this.value =
      this.target === 1
        ? Math.min(1, this.value + dt * speed)
        : Math.max(0, this.value - dt * speed)
    const eased = this.target === 1 ? easeOutBack(this.value) : this.value * this.value
    this.object.visible = this.value > 0.001
    this.object.scale.setScalar(Math.max(0.0001, eased * this.baseScale))
  }
}
