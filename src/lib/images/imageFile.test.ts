import { afterEach, describe, expect, it, vi } from 'vitest'

import { fitWithin, ICON_MAX_EDGE, imageFileToDataUrl } from './imageFile'

const SMALL = 'data:image/webp;base64,AA=='

function stubImage(width: number, height: number, output = SMALL) {
  const drawImage = vi.fn()
  const close = vi.fn()
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width, height, close })),
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as RenderingContext)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(output)
  return { drawImage, close }
}

const image = (type: string) => new Blob(['x'.repeat(4_000)], { type })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('fitWithin', () => {
  it('keeps the proportions and never enlarges', () => {
    expect(fitWithin({ width: 1024, height: 512 }, 128)).toEqual({ width: 128, height: 64 })
    expect(fitWithin({ width: 40, height: 20 }, 128)).toEqual({ width: 40, height: 20 })
    expect(fitWithin({ width: 5000, height: 1 }, 128)).toEqual({ width: 128, height: 1 })
  })
})

describe('imageFileToDataUrl', () => {
  it('stores a large picture at icon size', async () => {
    const { drawImage, close } = stubImage(1024, 512)
    expect(await imageFileToDataUrl(image('image/png'), ICON_MAX_EDGE)).toBe(SMALL)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 128, 64)
    expect(close).toHaveBeenCalled()
  })

  it('leaves vector and animated pictures as they are', async () => {
    stubImage(1024, 512)
    for (const type of ['image/svg+xml', 'image/gif']) {
      expect(await imageFileToDataUrl(image(type), ICON_MAX_EDGE)).toContain(`data:${type}`)
    }
  })

  it('keeps the original when resizing fails or saves nothing', async () => {
    stubImage(64, 64, `data:image/webp;base64,${'A'.repeat(9_000)}`)
    expect(await imageFileToDataUrl(image('image/png'), ICON_MAX_EDGE)).toContain('data:image/png')

    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('not decodable')))
    expect(await imageFileToDataUrl(image('image/png'), ICON_MAX_EDGE)).toContain('data:image/png')
  })
})
