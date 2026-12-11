import { useEffect, useState } from 'react'

import { chatAttachmentInfo, chatReadImage, chatSaveAttachment } from '../../lib/tauri'
import type { ChatAttachment } from '../../lib/types'

export const MAX_ATTACHMENTS = 10
export const MAX_PASTE_BYTES = 25 * 1024 * 1024
export const attachmentDrafts = new Map<string, ChatAttachment[]>()

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export async function attachmentsFromPaths(paths: string[]): Promise<ChatAttachment[]> {
  const results = await Promise.allSettled(paths.map((path) => chatAttachmentInfo(path)))
  return results.flatMap((result) =>
    result.status === 'fulfilled'
      ? [
          {
            path: result.value.path,
            name: result.value.name,
            size: result.value.size,
            image: result.value.mime !== null,
          },
        ]
      : [],
  )
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result ?? '')
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

export async function attachmentsFromFiles(files: File[]): Promise<ChatAttachment[]> {
  const paths: string[] = []
  for (const file of files) {
    const extension = file.type.startsWith('image/') ? `.${file.type.slice(6)}` : ''
    const name = file.name || `pasted${extension}`
    paths.push(await chatSaveAttachment(name, await readAsBase64(file)))
  }
  return attachmentsFromPaths(paths)
}

export function mergeAttachments(
  current: ChatAttachment[],
  added: ChatAttachment[],
): ChatAttachment[] {
  const seen = new Set(current.map((item) => item.path))
  return [...current, ...added.filter((item) => !seen.has(item.path))].slice(0, MAX_ATTACHMENTS)
}

export function useImagePreview(path: string, enabled: boolean): string | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    chatReadImage(path)
      .then(({ mime, data }) => {
        if (!cancelled) setSrc(`data:${mime};base64,${data}`)
      })
      .catch(() => {
        if (!cancelled) setSrc(null)
      })
    return () => {
      cancelled = true
    }
  }, [enabled, path])
  return src
}
