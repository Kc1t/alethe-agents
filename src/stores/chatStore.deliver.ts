/** Hands a prompt and its attachments to a running agent, as a new turn or inside the current one. */
import { chatReadImage, chatSend, chatWrite } from '../lib/tauri'
import type { ChatAttachment, ChatConversation } from '../lib/types'
import type { AcpClient } from './chatStore.acp'
import { API_IMAGE_LIMIT } from './chatStore.constants'
import { codexApprovalPolicy, mentionedSkills } from './chatStore.helpers'
import { codexLinks } from './chatStore.runtime'
import type { ChatState } from './chatStore.types'

export type DeliverOptions = {
  /** Claude puts the message ahead of what it is doing, and repeats this id once it reads it. */
  uuid?: string
  /** Codex turn that takes the message, instead of a new turn. */
  steerTurnId?: string
  /** OpenCode hands the message to whatever turn is running. */
  steer?: boolean
}

export type ChatDeliver = (
  conv: ChatConversation,
  prompt: string,
  attachments: ChatAttachment[],
  options?: DeliverOptions,
) => Promise<void>

export function createDeliver(
  get: () => ChatState,
  acp: Pick<AcpClient, 'prompt' | 'steer'>,
): ChatDeliver {
  return async (conv, prompt, attachments, options = {}) => {
    const images: { attachment: ChatAttachment; data?: { mime: string; data: string } }[] = []
    const listed: ChatAttachment[] = []
    for (const attachment of attachments) {
      if (!attachment.image) continue
      if (conv.agent === 'codex') {
        images.push({ attachment })
        continue
      }
      try {
        const data = await chatReadImage(attachment.path)
        // The API caps an image at 5 MB of base64; bigger ones go as a path the agent reads itself
        if (data.data.length > API_IMAGE_LIMIT) listed.push(attachment)
        else images.push({ attachment, data })
      } catch {
        listed.push(attachment)
      }
    }
    const paths = [...attachments.filter((item) => !item.image), ...listed].map((item) => item.path)
    const text =
      paths.length > 0
        ? `${prompt}\n\nAttached files (read them from disk):\n${paths.map((path) => `- ${path}`).join('\n')}`
        : prompt
    if (conv.agent === 'opencode') {
      const content = [
        { type: 'text', text },
        ...images.flatMap(({ data }) =>
          data ? [{ type: 'image', mimeType: data.mime, data: data.data }] : [],
        ),
      ]
      await (options.steer ? acp.steer(conv, content) : acp.prompt(conv, content))
      return
    }
    if (conv.agent !== 'codex') {
      const content = [
        { type: 'text', text },
        ...images.flatMap(({ data }) =>
          data
            ? [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: data.mime, data: data.data },
                },
              ]
            : [],
        ),
      ]
      if (options.uuid) {
        await chatWrite(conv.id, {
          type: 'user',
          uuid: options.uuid,
          // Stops the reply being written, not the task: Claude reads this and carries on
          priority: 'now',
          message: { role: 'user', content },
        })
        return
      }
      await chatSend(conv.id, content)
      return
    }
    const link = codexLinks.get(conv.id)
    if (!link) throw new Error('codex is not running')
    const threadId = await link.ready
    const input = [
      { type: 'text', text },
      ...images.map(({ attachment }) => ({ type: 'localImage', path: attachment.path })),
      ...mentionedSkills(prompt, get().codexSkills ?? []).map((skill) => ({
        type: 'skill',
        name: skill.name,
        path: skill.path,
      })),
    ]
    link.nextRequest += 1
    const id = link.nextRequest
    if (options.steerTurnId) {
      const accepted = new Promise<void>((resolve, reject) =>
        link.waiting.set(id, { resolve, reject }),
      )
      const params = { threadId, input, expectedTurnId: options.steerTurnId }
      await chatWrite(conv.id, { id, method: 'turn/steer', params })
      await accepted
      return
    }
    await chatWrite(conv.id, {
      id,
      method: 'turn/start',
      params: {
        threadId,
        input,
        approvalPolicy: codexApprovalPolicy(conv),
        ...(conv.effort ? { effort: conv.effort } : {}),
      },
    })
  }
}
