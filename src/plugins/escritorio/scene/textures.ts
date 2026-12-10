import { CanvasTexture, type Color, RepeatWrapping, SRGBColorSpace } from 'three'

import type { OfficePalette } from '../palette'

export function css(color: Color, alpha = 1): string {
  const { r, g, b } = color.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace)
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`
}

function canvas(width: number, height: number) {
  const element = document.createElement('canvas')
  element.width = width
  element.height = height
  return { element, ctx: element.getContext('2d') }
}

function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return (state - 1) / 2147483646
  }
}

/** Dark floorboards: staggered planks, a hair of grain, dark gaps. One tile is 2 m square. */
export function plankTexture(palette: OfficePalette): CanvasTexture {
  const { element, ctx } = canvas(1024, 1024)
  if (ctx) {
    const random = seeded(11)
    const rows = 10
    const h = element.height / rows
    for (let row = 0; row < rows; row++) {
      let x = -random() * 300
      while (x < element.width) {
        const length = 260 + random() * 300
        const tone = palette.floor.clone().lerp(palette.floorAlt, random())
        ctx.fillStyle = css(tone)
        ctx.fillRect(x, row * h, length, h)
        ctx.fillStyle = css(palette.ink, 0.06)
        for (let grain = 0; grain < 5; grain++) {
          ctx.fillRect(x, row * h + 6 + random() * (h - 12), length, 1)
        }
        ctx.fillStyle = css(palette.plankGap, 0.9)
        ctx.fillRect(x, row * h, 3, h)
        x += length
      }
      ctx.fillStyle = css(palette.plankGap, 0.9)
      ctx.fillRect(0, row * h, element.width, 3)
    }
  }
  const texture = new CanvasTexture(element)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.anisotropy = 8
  return texture
}

/** A skyline seen through a tall window: night with lit windows, or a pale day. */
export function cityTexture(palette: OfficePalette, seed: number): CanvasTexture {
  const { element, ctx } = canvas(256, 512)
  if (ctx) {
    const random = seeded(seed)
    ctx.fillStyle = css(palette.sky)
    ctx.fillRect(0, 0, element.width, element.height)
    let x = -10
    while (x < element.width) {
      const w = 26 + random() * 46
      const top = 70 + random() * 260
      const far = random() > 0.5
      ctx.fillStyle = css(far ? palette.cityFar : palette.city)
      ctx.fillRect(x, top, w, element.height - top)
      if (!palette.day) {
        for (let wy = top + 8; wy < element.height - 6; wy += 11) {
          for (let wx = x + 4; wx < x + w - 5; wx += 8) {
            if (random() > 0.62) continue
            const lit = palette.cityLights[Math.floor(random() * palette.cityLights.length)]
            ctx.fillStyle = css(lit, far ? 0.35 : 0.75)
            ctx.fillRect(wx, wy, 4, 5)
          }
        }
      } else {
        ctx.fillStyle = css(palette.paper, 0.18)
        for (let wy = top + 8; wy < element.height - 6; wy += 12) ctx.fillRect(x + 3, wy, w - 6, 3)
      }
      x += w + random() * 6
    }
  }
  const texture = new CanvasTexture(element)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** Raindrops and streaks on glass; scrolled down over the skyline. */
export function rainTexture(palette: OfficePalette): CanvasTexture {
  const { element, ctx } = canvas(256, 512)
  if (ctx) {
    const random = seeded(29)
    for (let i = 0; i < 260; i++) {
      const x = random() * element.width
      const y = random() * element.height
      const streak = random() > 0.8
      ctx.fillStyle = css(palette.paper, 0.18 + random() * 0.3)
      if (streak) ctx.fillRect(x, y, 1.2, 14 + random() * 26)
      else {
        ctx.beginPath()
        ctx.arc(x, y, 0.8 + random() * 1.8, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  const texture = new CanvasTexture(element)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  return texture
}

/**
 * A soft round falloff used for contact shadows (multiplied, ink) and for pools of LED light on
 * the floor (added, in the agent's color). Alpha only; the color comes from the material.
 */
export function softSpotTexture(): CanvasTexture {
  const size = 128
  const { element, ctx } = canvas(size, size)
  if (ctx) {
    const image = ctx.createImageData(size, size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x + 0.5) / size - 0.5
        const dy = (y + 0.5) / size - 0.5
        const d = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2)
        const a = Math.pow(1 - d, 2.2)
        const i = (y * size + x) * 4
        image.data[i] = 255
        image.data[i + 1] = 255
        image.data[i + 2] = 255
        image.data[i + 3] = Math.round(a * 255)
      }
    }
    ctx.putImageData(image, 0, 0)
  }
  return new CanvasTexture(element)
}
