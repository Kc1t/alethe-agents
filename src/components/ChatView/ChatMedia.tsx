import { ExternalLink, Image as ImageIcon, Play, X } from 'lucide-react'
import { useContext, useState } from 'react'
import { createPortal } from 'react-dom'

import { useOnEscape } from '../../hooks/useOnEscape'
import { isRemoteUrl, splitLinks, type VideoEmbed, videoEmbedsIn } from '../../lib/chat/chatMedia'
import { useT } from '../../lib/i18n'
import { openInBrowser } from '../../lib/tauri'
import { useImagePreview } from './attachments'
import { ChatMediaContext, type LightboxImage, useChatLightbox } from './chatLightbox'
import styles from './ChatMedia.module.css'
import { absolutePath, openFileInVscode } from './chatPaths'

const PROVIDERS: Record<VideoEmbed['provider'], string> = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  loom: 'Loom',
}

function localPath(src: string, cwd: string): string {
  const path = decodeURI(src.replace(/^file:\/\/\/?/i, ''))
  return cwd ? absolutePath(path, cwd) : path
}

function hostOf(src: string): string {
  try {
    return new URL(src).hostname
  } catch {
    return src
  }
}

function Thumb({
  image,
  className,
  onError,
}: {
  image: LightboxImage
  className?: string
  onError?: () => void
}) {
  const t = useT()
  const open = useChatLightbox((s) => s.open)
  return (
    <button
      type="button"
      className={`${styles.thumb} ${className ?? ''}`}
      title={t('chatMode.media.enlarge')}
      aria-label={image.alt || t('chatMode.media.enlarge')}
      onClick={() => open(image)}
    >
      <img src={image.src} alt={image.alt} draggable={false} loading="lazy" onError={onError} />
    </button>
  )
}

function RemoteImage({ src, alt }: { src: string; alt: string }) {
  const t = useT()
  const { owner } = useContext(ChatMediaContext)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <a
        href={src}
        onClick={(event) => {
          event.preventDefault()
          void openInBrowser(src)
        }}
      >
        {alt || src}
      </a>
    )
  }
  if (!loaded) {
    // Remote images wait for a click so model output cannot ping URLs on its own
    return (
      <button type="button" className={styles.remote} onClick={() => setLoaded(true)} title={src}>
        <ImageIcon size={14} />
        <span className={styles.remoteName}>{alt || hostOf(src)}</span>
        <span className={styles.remoteAction}>{t('chatMode.media.loadImage')}</span>
      </button>
    )
  }
  return (
    <span className={styles.inline}>
      <Thumb image={{ src, alt, owner, source: src }} onError={() => setFailed(true)} />
    </span>
  )
}

function LocalImage({ src, alt }: { src: string; alt: string }) {
  const { owner, cwd } = useContext(ChatMediaContext)
  const path = src.startsWith('data:') ? null : localPath(src, cwd)
  const preview = useImagePreview(path ?? '', path !== null)
  const data = path === null ? src : preview
  if (!data) return <span className={styles.missing}>{alt || src}</span>
  return (
    <span className={styles.inline}>
      <Thumb image={{ src: data, alt, owner, source: path ?? '' }} />
    </span>
  )
}

export function ChatImage({ src, alt = '' }: { src: string; alt?: string }) {
  return isRemoteUrl(src) ? <RemoteImage src={src} alt={alt} /> : <LocalImage src={src} alt={alt} />
}

export function ChatImageThumb({ image, className }: { image: LightboxImage; className?: string }) {
  return <Thumb image={image} className={className} />
}

function VideoCard({ embed }: { embed: VideoEmbed }) {
  const t = useT()
  const [playing, setPlaying] = useState(false)
  const provider = PROVIDERS[embed.provider]
  return (
    <div className={styles.video}>
      {playing ? (
        <iframe
          className={styles.frame}
          src={embed.embedUrl}
          title={provider}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        />
      ) : (
        <button
          type="button"
          className={styles.poster}
          onClick={() => setPlaying(true)}
          aria-label={t('chatMode.media.play', { provider })}
        >
          {embed.thumbnail ? (
            <img src={embed.thumbnail} alt="" draggable={false} loading="lazy" />
          ) : null}
          <span className={styles.play}>
            <Play size={18} />
          </span>
        </button>
      )}
      <div className={styles.videoBar}>
        <span className={styles.provider}>{provider}</span>
        <span className={styles.videoUrl} title={embed.url}>
          {embed.url}
        </span>
        {playing ? (
          <button
            type="button"
            onClick={() => setPlaying(false)}
            title={t('chatMode.media.stop')}
            aria-label={t('chatMode.media.stop')}
          >
            <X size={12} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void openInBrowser(embed.url)}
          title={t('xterm.openInBrowser')}
          aria-label={t('xterm.openInBrowser')}
        >
          <ExternalLink size={12} />
        </button>
      </div>
    </div>
  )
}

export function ChatVideoEmbeds({ text }: { text: string }) {
  const embeds = videoEmbedsIn(text)
  if (embeds.length === 0) return null
  return (
    <div className={styles.embeds}>
      {embeds.map((embed) => (
        <VideoCard key={`${embed.provider}:${embed.id}`} embed={embed} />
      ))}
    </div>
  )
}

export function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            className={styles.link}
            onClick={(event) => {
              event.preventDefault()
              void openInBrowser(part.href ?? '')
            }}
          >
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </>
  )
}

export function ChatLightbox({ owner }: { owner: string }) {
  const t = useT()
  const image = useChatLightbox((s) => (s.image?.owner === owner ? s.image : null))
  const close = useChatLightbox((s) => s.close)
  const [zoomed, setZoomed] = useState(false)
  useOnEscape(
    (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      setZoomed(false)
      close()
    },
    image !== null,
    { capture: true },
  )
  if (!image) return null
  const openSource = () => {
    if (isRemoteUrl(image.source)) void openInBrowser(image.source)
    else if (image.source) openFileInVscode(image.source, '')
  }
  return createPortal(
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || t('chatMode.media.image')}
      onClick={() => {
        setZoomed(false)
        close()
      }}
    >
      <div className={styles.lightboxBar} onClick={(event) => event.stopPropagation()}>
        <span className={styles.lightboxName} title={image.source}>
          {image.alt || image.source.split(/[\\/]/).pop() || t('chatMode.media.image')}
        </span>
        {image.source ? (
          <button
            type="button"
            onClick={openSource}
            title={t('chatMode.media.openSource')}
            aria-label={t('chatMode.media.openSource')}
          >
            <ExternalLink size={15} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setZoomed(false)
            close()
          }}
          title={t('common.close')}
          aria-label={t('common.close')}
        >
          <X size={15} />
        </button>
      </div>
      <div className={`${styles.stage} ${zoomed ? styles.zoomed : ''}`}>
        <img
          src={image.src}
          alt={image.alt}
          draggable={false}
          title={t(zoomed ? 'chatMode.media.fit' : 'chatMode.media.actualSize')}
          onClick={(event) => {
            event.stopPropagation()
            setZoomed(!zoomed)
          }}
        />
      </div>
    </div>,
    document.body,
  )
}
