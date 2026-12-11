import {
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  ListPlus,
  Loader2,
  Mic,
  Paperclip,
  Square,
  X,
} from 'lucide-react'
import { type CSSProperties, type ReactNode, useContext, useEffect, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import type { ChatAttachment, ChatPermissionMode } from '../../lib/types'
import type { QueuedMessage } from '../../stores/chatStore'
import { useUiStore } from '../../stores/uiStore'
import { formatBytes, useImagePreview } from './attachments'
import { ChatMediaContext } from './chatLightbox'
import { ChatImageThumb } from './ChatMedia'
import styles from './ChatView.module.css'
import { insertMention, mentionAt, rankFiles } from './fileMentions'
import { formatTokens } from './format'
import { findCommand, matchCommands, matchOptions } from './slashCommands'
import { useDictation } from './useDictation'

export type ChatFolderOption = { key: string; label: string; hint: string; select: () => void }

export type MenuOption = { value: string; label: string; description: string }

export type MenuSection = { heading: string; icon?: ReactNode; options: MenuOption[] }

export type SlashCommand = {
  name: string
  description: string
  hint?: string
  insert?: string
  aliases?: string[]
  // Choices offered after "/name ", like the model list for /model
  options?: MenuOption[]
  run?: (args: string) => void
}

export type ComposerMenu = {
  label: string
  icon?: ReactNode
  sections: MenuSection[]
  value: string
  onSelect: (value: string) => void
}

function Menu({
  label,
  icon,
  sections,
  value,
  onSelect,
  mono = false,
  align = 'left',
  wide = false,
}: {
  label: string
  icon?: ReactNode
  sections: MenuSection[]
  value: string
  onSelect: (value: string) => void
  mono?: boolean
  align?: 'left' | 'right'
  wide?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={ref} className={styles.menuAnchor}>
      <button
        type="button"
        className={`${styles.pill} ${mono ? styles.pillMono : ''} ${open ? styles.pillOpen : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {icon}
        <span className={styles.pillLabel}>{label}</span>
        <ChevronDown size={11} className={styles.chev} />
      </button>
      {open ? (
        <div
          className={`${styles.pop} ${align === 'right' ? styles.popRight : ''} ${wide ? styles.popWide : ''}`}
          role="menu"
        >
          {sections.map((section, index) => (
            <div key={section.heading}>
              {index > 0 ? <hr className={styles.popRule} /> : null}
              <div className={styles.popHead}>
                {section.icon}
                {section.heading}
              </div>
              {section.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === value}
                  className={styles.opt}
                  onClick={() => {
                    onSelect(option.value)
                    setOpen(false)
                  }}
                >
                  <span className={styles.optName}>{option.label}</span>
                  <span className={styles.optDesc}>{option.description}</span>
                  {option.value === value ? <Check size={14} className={styles.optCheck} /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function AttachmentChip({
  attachment,
  onRemove,
}: {
  attachment: ChatAttachment
  onRemove?: () => void
}) {
  const t = useT()
  const { owner } = useContext(ChatMediaContext)
  const preview = useImagePreview(attachment.path, attachment.image)
  return (
    <div className={attachment.image ? styles.attImg : styles.attFile} title={attachment.path}>
      {attachment.image ? (
        preview ? (
          <ChatImageThumb
            className={styles.attThumb}
            image={{ src: preview, alt: attachment.name, owner, source: attachment.path }}
          />
        ) : (
          <span className={styles.attIcon}>
            <FileText size={14} />
          </span>
        )
      ) : (
        <>
          <span className={styles.attIcon}>
            <FileText size={14} />
          </span>
          <span className={styles.attMeta}>
            <span className={styles.attName}>{attachment.name}</span>
            <span className={styles.attSize}>{formatBytes(attachment.size)}</span>
          </span>
        </>
      )}
      {onRemove ? (
        <button
          type="button"
          className={styles.attRemove}
          onClick={onRemove}
          title={t('chatMode.attach.remove')}
          aria-label={t('chatMode.attach.remove')}
        >
          <X size={10} />
        </button>
      ) : null}
    </div>
  )
}

// Unsent text stays with its conversation when the pane switches to another one
const textDrafts = new Map<string, string>()

const CONTEXT_WARN_AT = 0.8

function ContextMeter({
  context,
  onCompact,
}: {
  context: { used: number; window?: number }
  onCompact: (() => void) | null
}) {
  const t = useT()
  const ratio = context.window ? Math.min(1, context.used / context.window) : null
  const percent = ratio === null ? null : Math.round(ratio * 100)
  const detail = context.window
    ? t('chatMode.context.detail', {
        used: formatTokens(context.used),
        window: formatTokens(context.window),
      })
    : t('chatMode.context.used', { used: formatTokens(context.used) })
  const title = onCompact ? `${detail} · ${t('chatMode.context.compact')}` : detail
  const content = (
    <>
      <svg className={styles.ctxRing} viewBox="0 0 12 12" aria-hidden>
        <circle className={styles.ctxTrack} cx="6" cy="6" r="4.5" />
        <circle
          className={styles.ctxFill}
          cx="6"
          cy="6"
          r="4.5"
          pathLength={100}
          strokeDasharray={`${(ratio ?? 0) * 100} 100`}
        />
      </svg>
      <span>{percent === null ? formatTokens(context.used) : `${percent}%`}</span>
    </>
  )
  const warn = ratio !== null && ratio >= CONTEXT_WARN_AT
  return onCompact ? (
    <button
      type="button"
      className={`${styles.ctx} ${warn ? styles.ctxWarn : ''}`}
      onClick={onCompact}
      title={title}
      aria-label={title}
    >
      {content}
    </button>
  ) : (
    <span className={`${styles.ctx} ${warn ? styles.ctxWarn : ''}`} title={title}>
      {content}
    </span>
  )
}

export function ChatComposer({
  busy,
  canSend,
  agentMenu,
  modelMenu,
  effortMenu,
  commands,
  files,
  queued,
  onUnqueue,
  context,
  onCompact,
  onNeedFiles,
  insertRequest,
  permissionMode,
  modes,
  folder,
  folderOptions,
  attachments,
  dropping,
  onAttach,
  onPasteFiles,
  onRemoveAttachment,
  onSend,
  onStop,
  onPermissionMode,
  onCycleMode,
  history,
  autoFocusKey,
  autoFocus = true,
}: {
  busy: boolean
  canSend: boolean
  agentMenu: ComposerMenu | null
  modelMenu: ComposerMenu
  effortMenu: ComposerMenu | null
  commands: SlashCommand[]
  files: string[] | null
  queued: QueuedMessage[]
  context: { used: number; window?: number } | null
  onCompact: (() => void) | null
  onUnqueue: (id: string) => void
  onNeedFiles: () => void
  insertRequest: { text: string; nonce: number } | null
  permissionMode: ChatPermissionMode
  modes: MenuOption[]
  folder: { key: string; label: string } | null
  folderOptions: ChatFolderOption[] | null
  attachments: ChatAttachment[]
  dropping: boolean
  onAttach: () => void
  onPasteFiles: (files: File[]) => void
  onRemoveAttachment: (path: string) => void
  onSend: (text: string) => void
  onStop: () => void
  onPermissionMode: (mode: ChatPermissionMode) => void
  onCycleMode: () => void
  history: string[]
  autoFocusKey: string
  autoFocus?: boolean
}) {
  const t = useT()
  const [text, setText] = useState(() => textDrafts.get(autoFocusKey) ?? '')
  const textRef = useRef(text)
  textRef.current = text
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [argDismissed, setArgDismissed] = useState<string | null>(null)
  const [caret, setCaret] = useState(0)
  const [mentionDismissedAt, setMentionDismissedAt] = useState<number | null>(null)
  const [browsing, setBrowsing] = useState<{ index: number; draft: string } | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const slashRef = useRef<HTMLDivElement | null>(null)
  const dictation = useDictation((spoken) => {
    setText((current) => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken))
    inputRef.current?.focus()
  })
  const listening = dictation.phase === 'recording'

  const slashQuery = text.startsWith('/') && !/\s/.test(text) ? text.slice(1) : null
  const slashMatches = slashQuery === null ? [] : matchCommands(commands, slashQuery)
  const slashOpen = slashQuery !== null && !slashDismissed && commands.length > 0
  const argParts = slashQuery === null ? /^\/(\S+) ([^\n]*)$/.exec(text) : null
  const argCommand = argParts ? findCommand(commands, argParts[1]) : undefined
  const argOpen = Boolean(argCommand?.options?.length) && argDismissed !== text.split(' ')[0]
  const argMatches =
    argOpen && argCommand?.options ? matchOptions(argCommand.options, argParts?.[2] ?? '') : []
  const mention = slashOpen || argOpen ? null : mentionAt(text, caret)
  const mentionMatches = mention && files ? rankFiles(files, mention.query) : []
  const mentionOpen = mention !== null && mentionDismissedAt !== mention.start
  const popupCount = slashOpen
    ? slashMatches.length
    : argOpen
      ? argMatches.length
      : mentionOpen
        ? mentionMatches.length
        : 0

  const mentionActive = mention !== null
  useEffect(() => {
    if (mentionActive) onNeedFiles()
  }, [mentionActive, onNeedFiles])

  useEffect(() => {
    setSlashIndex(0)
  }, [mention?.query, mention?.start])

  const pickFile = (file: string) => {
    if (!mention) return
    const next = insertMention(text, mention, file, caret)
    setText(next.text)
    setCaret(next.caret)
    window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(next.caret, next.caret)
    })
  }

  const pickActive = () => {
    if (slashOpen) pickCommand(slashMatches[slashIndex] ?? slashMatches[0])
    else if (argOpen) pickArg(argMatches[slashIndex] ?? argMatches[0])
    else if (mentionOpen) pickFile(mentionMatches[slashIndex] ?? mentionMatches[0])
  }

  const pickArg = (option: MenuOption | undefined) => {
    if (!option || !argCommand?.run) return
    argCommand.run(option.value)
    setText('')
    inputRef.current?.focus()
  }

  useEffect(() => {
    setSlashIndex(0)
    if (slashQuery === null) setSlashDismissed(false)
  }, [slashQuery])

  const argQuery = argParts?.[2] ?? null
  useEffect(() => {
    setSlashIndex(0)
  }, [argQuery])

  useEffect(() => {
    slashRef.current
      ?.querySelector(`[data-index="${slashIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [slashIndex])

  useEffect(() => {
    if (!insertRequest) return
    setText(insertRequest.text)
    inputRef.current?.focus()
  }, [insertRequest])

  const pickCommand = (command: SlashCommand) => {
    if (command.run && !command.options?.length && !command.hint) {
      command.run('')
      setText('')
    } else {
      setArgDismissed(null)
      setText(command.insert ?? `/${command.name} `)
    }
    inputRef.current?.focus()
  }

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocusKey, autoFocus])

  useEffect(() => {
    setBrowsing(null)
    setText(textDrafts.get(autoFocusKey) ?? '')
    return () => {
      if (textRef.current) textDrafts.set(autoFocusKey, textRef.current)
      else textDrafts.delete(autoFocusKey)
    }
  }, [autoFocusKey])

  const recall = (step: -1 | 1): boolean => {
    const element = inputRef.current
    if (!element || element.selectionStart !== element.selectionEnd) return false
    const position = element.selectionStart
    const onEdge =
      step < 0 ? !text.slice(0, position).includes('\n') : !text.slice(position).includes('\n')
    if (!onEdge || history.length === 0) return false
    const from = browsing?.index ?? history.length
    const index = from + step
    if (index < 0 || (step > 0 && browsing === null)) return false
    if (index >= history.length) {
      setText(browsing?.draft ?? '')
      setBrowsing(null)
      return true
    }
    setText(history[index])
    setBrowsing({ index, draft: browsing?.draft ?? text })
    window.requestAnimationFrame(() => {
      const end = history[index].length
      inputRef.current?.setSelectionRange(end, end)
    })
    return true
  }

  useEffect(() => {
    const element = inputRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 240)}px`
  }, [text])

  const modeLabel = modes.find((option) => option.value === permissionMode)?.label ?? permissionMode
  const ready = canSend && (text.trim().length > 0 || attachments.length > 0)

  const submit = () => {
    const local = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
    const command = local ? findCommand(commands, local[1]) : undefined
    if (command?.run) {
      command.run(local?.[2]?.trim() ?? '')
      setText('')
      setBrowsing(null)
      return
    }
    if (!ready) return
    onSend(text.trim() || t('chatMode.attach.defaultPrompt'))
    setText('')
    setBrowsing(null)
  }

  return (
    <div className={`${styles.composer} ${dropping ? styles.composerDrop : ''}`}>
      {slashOpen ? (
        <div ref={slashRef} className={styles.slashPop} role="listbox">
          {slashMatches.length === 0 ? (
            <div className={styles.slashEmpty}>{t('chatMode.slash.empty')}</div>
          ) : (
            slashMatches.map((command, index) => (
              <button
                key={command.name}
                type="button"
                role="option"
                aria-selected={index === slashIndex}
                data-index={index}
                data-active={index === slashIndex}
                className={styles.slashOpt}
                onMouseEnter={() => setSlashIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickCommand(command)}
              >
                <span className={styles.slashName}>
                  {command.insert ? '$' : '/'}
                  {command.name}
                  {command.hint ? <span className={styles.slashHint}> {command.hint}</span> : null}
                </span>
                <span className={styles.slashDesc}>{command.description}</span>
              </button>
            ))
          )}
        </div>
      ) : argOpen && argCommand ? (
        <div ref={slashRef} className={styles.slashPop} role="listbox">
          {argMatches.length === 0 ? (
            <div className={styles.slashEmpty}>{t('chatMode.slash.noOption')}</div>
          ) : (
            argMatches.map((option, index) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={index === slashIndex}
                data-index={index}
                data-active={index === slashIndex}
                className={styles.slashOpt}
                onMouseEnter={() => setSlashIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickArg(option)}
              >
                <span className={styles.slashName}>{option.label}</span>
                <span className={styles.slashDesc}>{option.description}</span>
              </button>
            ))
          )}
        </div>
      ) : mentionOpen ? (
        <div ref={slashRef} className={styles.slashPop} role="listbox">
          {files === null ? (
            <div className={styles.slashEmpty}>{t('chatMode.mention.loading')}</div>
          ) : mentionMatches.length === 0 ? (
            <div className={styles.slashEmpty}>{t('chatMode.mention.empty')}</div>
          ) : (
            mentionMatches.map((file, index) => {
              const slash = file.lastIndexOf('/')
              return (
                <button
                  key={file}
                  type="button"
                  role="option"
                  aria-selected={index === slashIndex}
                  data-index={index}
                  data-active={index === slashIndex}
                  className={styles.slashOpt}
                  onMouseEnter={() => setSlashIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickFile(file)}
                >
                  <span className={styles.slashName}>{file.slice(slash + 1)}</span>
                  <span className={styles.slashDesc}>{slash > 0 ? file.slice(0, slash) : ''}</span>
                </button>
              )
            })
          )}
        </div>
      ) : null}
      {dropping ? (
        <div className={styles.dropStrip}>
          <Paperclip size={14} />
          {t('chatMode.attach.drop')}
          <span>{t('chatMode.attach.dropHint')}</span>
        </div>
      ) : null}
      {dictation.error ? (
        <div className={styles.dictationNote} role="status">
          <Mic size={13} />
          <span>
            {dictation.error === 'noModel'
              ? t('chatMode.voice.noModel')
              : t('chatMode.voice.failed')}
          </span>
          {dictation.error === 'noModel' ? (
            <button
              type="button"
              className={styles.dictationLink}
              onClick={() => {
                dictation.clearError()
                useUiStore.getState().openModal_('preferences', { category: 'voice' })
              }}
            >
              {t('chatMode.voice.openSettings')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.dictationDismiss}
            onClick={dictation.clearError}
            aria-label={t('chatMode.attach.remove')}
          >
            <X size={11} />
          </button>
        </div>
      ) : null}
      {queued.length > 0 ? (
        <div className={styles.queue}>
          <span className={styles.queueHead}>
            {t('chatMode.queue.title', { count: queued.length })}
          </span>
          {queued.map((item) => (
            <div key={item.id} className={styles.queueItem} title={item.text}>
              <span className={styles.queueText}>{item.text}</span>
              {item.attachments.length > 0 ? (
                <span className={styles.queueMeta}>
                  <Paperclip size={11} />
                  {item.attachments.length}
                </span>
              ) : null}
              <button
                type="button"
                className={styles.dictationDismiss}
                onClick={() => onUnqueue(item.id)}
                title={t('chatMode.queue.remove')}
                aria-label={t('chatMode.queue.remove')}
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {attachments.length > 0 ? (
        <div className={styles.attachments}>
          {attachments.map((attachment) => (
            <AttachmentChip
              key={attachment.path}
              attachment={attachment}
              onRemove={() => onRemoveAttachment(attachment.path)}
            />
          ))}
        </div>
      ) : null}
      <textarea
        ref={inputRef}
        className={styles.input}
        rows={1}
        value={text}
        placeholder={
          listening
            ? t('chatMode.voice.listening')
            : dictation.phase === 'transcribing'
              ? t('chatMode.voice.transcribing')
              : t('chatMode.placeholder')
        }
        onChange={(event) => {
          setText(event.target.value)
          setCaret(event.target.selectionStart)
          setBrowsing(null)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files)
          // Office apps put a picture of the selection next to the text; the text is what was meant
          if (files.length === 0 || event.clipboardData.getData('text/plain').trim()) return
          event.preventDefault()
          onPasteFiles(files)
        }}
        onKeyDown={(event) => {
          if (popupCount > 0) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setSlashIndex((index) => (index + step + popupCount) % popupCount)
              return
            }
            if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
              event.preventDefault()
              pickActive()
              return
            }
          }
          if (mentionOpen && mention && event.key === 'Escape') {
            event.preventDefault()
            setMentionDismissedAt(mention.start)
            return
          }
          if (listening && event.key === 'Escape') {
            event.preventDefault()
            dictation.cancel()
            return
          }
          if (slashOpen && event.key === 'Escape') {
            event.preventDefault()
            setSlashDismissed(true)
            return
          }
          if (argOpen && event.key === 'Escape') {
            event.preventDefault()
            setArgDismissed(text.split(' ')[0])
            return
          }
          if (event.key === 'Tab' && event.shiftKey && !text) {
            event.preventDefault()
            onCycleMode()
            return
          }
          if (
            (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            recall(event.key === 'ArrowUp' ? -1 : 1)
          ) {
            event.preventDefault()
            return
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
          } else if (event.key === 'Escape' && busy) {
            event.preventDefault()
            onStop()
          }
        }}
      />
      <div className={styles.cBar}>
        <button
          type="button"
          className={styles.pill}
          onClick={onAttach}
          title={t('chatMode.attach.button')}
          aria-label={t('chatMode.attach.button')}
        >
          <Paperclip size={14} />
        </button>
        <button
          type="button"
          className={`${styles.pill} ${listening ? styles.micLive : ''}`}
          style={listening ? ({ '--mic-level': dictation.level } as CSSProperties) : undefined}
          disabled={dictation.phase === 'starting' || dictation.phase === 'transcribing'}
          onClick={() => void (listening ? dictation.stop() : dictation.start())}
          title={listening ? t('chatMode.voice.stop') : t('chatMode.voice.start')}
          aria-label={listening ? t('chatMode.voice.stop') : t('chatMode.voice.start')}
          aria-pressed={listening}
        >
          {dictation.phase === 'starting' || dictation.phase === 'transcribing' ? (
            <Loader2 size={14} className={styles.micSpin} />
          ) : listening ? (
            <Square size={11} />
          ) : (
            <Mic size={14} />
          )}
        </button>
        {agentMenu ? <Menu {...agentMenu} /> : null}
        <Menu {...modelMenu} wide />
        {effortMenu ? <Menu {...effortMenu} /> : null}
        <Menu
          label={modeLabel}
          icon={
            <span
              className={`${styles.dot} ${permissionMode === 'bypassPermissions' ? styles.dotWait : styles.dotIdle}`}
            />
          }
          sections={[{ heading: t('chatMode.mode.heading'), options: modes }]}
          value={permissionMode}
          onSelect={(value) => onPermissionMode(value as ChatPermissionMode)}
        />
        <span className={styles.spacer} />
        {context ? <ContextMeter context={context} onCompact={busy ? null : onCompact} /> : null}
        {folder && folderOptions ? (
          <Menu
            label={folder.label}
            icon={<FolderOpen size={13} />}
            sections={[
              {
                heading: t('chatMode.folder.heading'),
                options: folderOptions.map((option) => ({
                  value: option.key,
                  label: option.label,
                  description: option.hint,
                })),
              },
            ]}
            value={folder.key}
            onSelect={(key) => folderOptions.find((option) => option.key === key)?.select()}
            mono
            align="right"
          />
        ) : folder ? (
          <span className={`${styles.pill} ${styles.pillMono} ${styles.pillStatic}`}>
            <FolderOpen size={13} />
            <span className={styles.pillLabel}>{folder.label}</span>
          </span>
        ) : null}
        {busy && ready ? (
          <button
            type="button"
            className={styles.send}
            onClick={submit}
            title={t('chatMode.queue.add')}
            aria-label={t('chatMode.queue.add')}
          >
            <ListPlus size={15} />
          </button>
        ) : null}
        {busy ? (
          <button
            type="button"
            className={`${styles.send} ${styles.sendStop}`}
            onClick={onStop}
            title={t('chatMode.stop')}
            aria-label={t('chatMode.stop')}
          >
            <i />
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.send} ${ready ? '' : styles.sendDim}`}
            onClick={submit}
            disabled={!ready}
            title={t('chatMode.send')}
            aria-label={t('chatMode.send')}
          >
            <ArrowUp size={15} />
          </button>
        )}
      </div>
    </div>
  )
}
