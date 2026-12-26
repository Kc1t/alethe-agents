import type { Locale } from '../../lib/types'

const FILES = import.meta.glob<string>('../../assets/whats-new/*/*.webp', {
  eager: true,
  import: 'default',
})

/** The picture of a version in the person's language, or in English. */
export function releasePicture(version: string, name: string, language: Locale): string | null {
  const folder = `../../assets/whats-new/v${version.replace(/\./g, '')}`
  return FILES[`${folder}/${name}.${language}.webp`] ?? FILES[`${folder}/${name}.en.webp`] ?? null
}
