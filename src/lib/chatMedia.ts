export type VideoEmbed = {
  url: string
  provider: 'youtube' | 'vimeo' | 'loom'
  id: string
  embedUrl: string
  thumbnail: string | null
}

const URL_PATTERN = /https?:\/\/[^\s<>()"'`\]]+/gi
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i
const MAX_EMBEDS = 3

function parse(raw: string): URL | null {
  try {
    return new URL(raw.replace(/[.,;:!?]+$/, ''))
  } catch {
    return null
  }
}

function youtubeId(url: URL): string | null {
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '')
  if (host === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null
  if (url.pathname === '/watch') return url.searchParams.get('v')
  const match = /^\/(?:shorts|embed|live|v)\/([\w-]+)/.exec(url.pathname)
  return match ? match[1] : null
}

function startSeconds(url: URL): number | null {
  const raw = url.searchParams.get('t') ?? url.searchParams.get('start')
  if (!raw) return null
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(raw)
  if (!match) return null
  const total = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)
  return total > 0 ? total : null
}

export function videoEmbed(raw: string): VideoEmbed | null {
  const url = parse(raw)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null
  const yt = youtubeId(url)
  if (yt && /^[\w-]{6,20}$/.test(yt)) {
    const start = startSeconds(url)
    return {
      url: url.href,
      provider: 'youtube',
      id: yt,
      embedUrl: `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1${start ? `&start=${start}` : ''}`,
      thumbnail: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
    }
  }
  const host = url.hostname.replace(/^www\./, '')
  const vimeo = host === 'vimeo.com' ? /^\/(\d{5,})/.exec(url.pathname) : null
  if (vimeo) {
    return {
      url: url.href,
      provider: 'vimeo',
      id: vimeo[1],
      embedUrl: `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1`,
      thumbnail: null,
    }
  }
  const loom = host === 'loom.com' ? /^\/(?:share|embed)\/([\da-f]{16,})/i.exec(url.pathname) : null
  if (loom) {
    return {
      url: url.href,
      provider: 'loom',
      id: loom[1],
      embedUrl: `https://www.loom.com/embed/${loom[1]}?autoplay=1`,
      thumbnail: null,
    }
  }
  return null
}

export function isImageUrl(raw: string): boolean {
  const url = parse(raw)
  return Boolean(url && /^https?:$/.test(url.protocol) && IMAGE_EXT.test(url.pathname))
}

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.test(path.trim())
}

export function isRemoteUrl(src: string): boolean {
  return /^https?:\/\//i.test(src)
}

export function videoEmbedsIn(text: string): VideoEmbed[] {
  const seen = new Set<string>()
  const embeds: VideoEmbed[] = []
  for (const match of text.matchAll(URL_PATTERN)) {
    const embed = videoEmbed(match[0])
    if (!embed || seen.has(`${embed.provider}:${embed.id}`)) continue
    seen.add(`${embed.provider}:${embed.id}`)
    embeds.push(embed)
    if (embeds.length === MAX_EMBEDS) break
  }
  return embeds
}

export function splitLinks(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const href = match[0].replace(/[.,;:!?]+$/, '')
    const start = match.index ?? 0
    if (start > last) parts.push({ text: text.slice(last, start) })
    parts.push({ text: href, href })
    last = start + href.length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}
