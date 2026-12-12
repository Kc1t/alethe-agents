import { describe, expect, it } from 'vitest'

import { isImagePath, isImageUrl, splitLinks, videoEmbed, videoEmbedsIn } from './chatMedia'

describe('videoEmbed', () => {
  it('reads every YouTube link shape', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://m.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    ]) {
      expect(videoEmbed(url)?.id).toBe('dQw4w9WgXcQ')
    }
    expect(videoEmbed('https://youtu.be/dQw4w9WgXcQ?t=1m30s')?.embedUrl).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&start=90',
    )
  })

  it('reads Vimeo and Loom and ignores other links', () => {
    expect(videoEmbed('https://vimeo.com/76979871')?.provider).toBe('vimeo')
    expect(
      videoEmbed('https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184')?.provider,
    ).toBe('loom')
    expect(videoEmbed('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(videoEmbed('javascript:alert(1)')).toBeNull()
  })
})

describe('videoEmbedsIn', () => {
  it('dedupes, strips trailing punctuation and caps the list', () => {
    const text =
      'See https://youtu.be/dQw4w9WgXcQ. Same https://www.youtube.com/watch?v=dQw4w9WgXcQ, and ' +
      'https://youtu.be/aaaaaaaaaaa https://youtu.be/bbbbbbbbbbb https://youtu.be/ccccccccccc'
    const embeds = videoEmbedsIn(text)
    expect(embeds.map((embed) => embed.id)).toEqual(['dQw4w9WgXcQ', 'aaaaaaaaaaa', 'bbbbbbbbbbb'])
  })
})

describe('links and images', () => {
  it('splits text around links', () => {
    expect(splitLinks('open https://a.dev/x, then go')).toEqual([
      { text: 'open ' },
      { text: 'https://a.dev/x', href: 'https://a.dev/x' },
      { text: ', then go' },
    ])
  })

  it('detects image URLs and paths', () => {
    expect(isImageUrl('https://a.dev/shot.PNG?w=2')).toBe(true)
    expect(isImageUrl('https://a.dev/page')).toBe(false)
    expect(isImagePath('C:\\shots\\ui.webp')).toBe(true)
    expect(isImagePath('src/app.tsx')).toBe(false)
  })
})
