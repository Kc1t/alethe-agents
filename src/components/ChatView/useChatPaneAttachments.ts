import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react'

import { useWebviewDragDrop } from '../../hooks/useWebviewDragDrop'
import { isDragOver } from '../../lib/events/webviewDragDrop'
import type { ChatAttachment, ChatConversation } from '../../lib/types'
import { attachmentDrafts, attachmentsFromPaths, mergeAttachments } from './attachments'

export type ChatPaneAttachments = {
  attachments: ChatAttachment[]
  setAttachments: Dispatch<SetStateAction<ChatAttachment[]>>
  dropping: boolean
  attachFromDialog: () => Promise<void>
}

/** The pane's pending attachments: kept per conversation, added by drag and drop or the dialog. */
export function useChatPaneAttachments(
  conv: ChatConversation | null,
  rootRef: MutableRefObject<HTMLDivElement | null>,
): ChatPaneAttachments {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const [dropping, setDropping] = useState(false)

  useEffect(() => {
    const key = conv?.id ?? ''
    setAttachments(attachmentDrafts.get(key) ?? [])
    return () => {
      if (attachmentsRef.current.length > 0) attachmentDrafts.set(key, attachmentsRef.current)
      else attachmentDrafts.delete(key)
    }
  }, [conv?.id])

  useWebviewDragDrop((event) => {
    const payload = event.payload
    if (payload.type === 'enter' || payload.type === 'over') {
      setDropping(isDragOver(event, rootRef.current))
    } else if (payload.type === 'leave') {
      setDropping(false)
    } else {
      setDropping(false)
      if (isDragOver(event, rootRef.current) && payload.paths.length > 0) {
        void attachmentsFromPaths(payload.paths).then((added) =>
          setAttachments((current) => mergeAttachments(current, added)),
        )
      }
    }
  })

  const attachFromDialog = async () => {
    const picked = await openDialog({ multiple: true, directory: false })
    if (!picked) return
    const paths = Array.isArray(picked) ? picked : [picked]
    const added = await attachmentsFromPaths(paths)
    setAttachments((current) => mergeAttachments(current, added))
  }

  return { attachments, setAttachments, dropping, attachFromDialog }
}
