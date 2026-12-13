import { Check, Copy } from 'lucide-react'
import { memo, type ReactNode, useState } from 'react'
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { useThrottledValue } from '../../hooks/useThrottledValue'
import { useT } from '../../lib/i18n'
import { openInBrowser } from '../../lib/tauri'
import styles from './ChatMarkdown.module.css'
import { ChatImage, ChatVideoEmbeds } from './ChatMedia'
import chatViewStyles from './ChatView.module.css'

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children)
  }
  return ''
}

function CodeBlock({ lang, code }: { lang: string | null; code: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.code}>
      <div className={styles.codeHead}>
        <span>{lang ?? t('chatMode.code.plain')}</span>
        <span className={chatViewStyles.spacer} />
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1200)
            })
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? t('chatMode.code.copied') : t('chatMode.code.copy')}
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  )
}

// Keeps Windows drive paths and file URLs so local images can render
function urlTransform(url: string): string {
  return /^([a-z]:[\\/]|file:)/i.test(url) ? url : defaultUrlTransform(url)
}

const components: Components = {
  img({ src, alt }) {
    return typeof src === 'string' && src ? <ChatImage src={src} alt={alt ?? ''} /> : null
  },
  a({ href, children, ...props }) {
    const external = Boolean(href && /^https?:\/\//i.test(href))
    return (
      <a
        {...props}
        href={href}
        onClick={(event) => {
          event.preventDefault()
          if (external && href) void openInBrowser(href)
        }}
      >
        {children}
      </a>
    )
  },
  pre({ children }) {
    const child = Array.isArray(children) ? children[0] : children
    const className =
      child && typeof child === 'object' && 'props' in child
        ? ((child as { props: { className?: string } }).props.className ?? '')
        : ''
    const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? null
    return <CodeBlock lang={lang} code={textOf(children).replace(/\n$/, '')} />
  },
}

/** About ten markdown renders a second while a reply streams in. */
const STREAMING_RENDER_MS = 100
const remarkPlugins = [remarkGfm]

const MarkdownBody = memo(function MarkdownBody({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      components={components}
      urlTransform={urlTransform}
    >
      {content}
    </ReactMarkdown>
  )
})

export const ChatMarkdown = memo(function ChatMarkdown({
  content,
  streaming = false,
}: {
  content: string
  streaming?: boolean
}) {
  const shown = useThrottledValue(content, STREAMING_RENDER_MS, streaming)
  return (
    <div className={`${chatViewStyles.prose} ${streaming ? chatViewStyles.streaming : ''}`}>
      <MarkdownBody content={shown} />
      {streaming ? null : <ChatVideoEmbeds text={content} />}
    </div>
  )
})
