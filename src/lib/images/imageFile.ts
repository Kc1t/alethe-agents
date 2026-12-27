export const ICON_MAX_EDGE = 128
export const PHOTO_MAX_EDGE = 256

const RESIZABLE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/bmp',
  'image/avif',
])
const OUTPUT_TYPE = 'image/webp'
const OUTPUT_QUALITY = 0.9

type ImageSize = { width: number; height: number }

export function fitWithin({ width, height }: ImageSize, maxEdge: number): ImageSize {
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function resizedDataUrl(file: Blob, maxEdge: number): Promise<string | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const size = fitWithin(bitmap, maxEdge)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, size.width, size.height)
    return canvas.toDataURL(OUTPUT_TYPE, OUTPUT_QUALITY)
  } finally {
    bitmap.close()
  }
}

export async function imageFileToDataUrl(file: Blob, maxEdge: number): Promise<string> {
  const original = await readAsDataUrl(file)
  if (!RESIZABLE_TYPES.has(file.type)) return original
  const resized = await resizedDataUrl(file, maxEdge).catch(() => null)
  return resized && resized.length < original.length ? resized : original
}
