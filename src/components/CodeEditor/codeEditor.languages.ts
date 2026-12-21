/**
 * File name → syntax language. The mapping is pure; every grammar loads through a dynamic import,
 * so neither this module nor its callers pull a language pack into the main bundle.
 */
import type { Extension } from '@codemirror/state'

import type { CodeLanguageId } from './codeEditor.types'

const EXTENSION_LANGUAGES: Readonly<Record<string, CodeLanguageId>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'css',
  less: 'css',
  html: 'html',
  htm: 'html',
  vue: 'html',
  svelte: 'html',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  rs: 'rust',
  py: 'python',
  pyi: 'python',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  env: 'properties',
  properties: 'properties',
  ini: 'properties',
  cfg: 'properties',
  conf: 'properties',
}

/** Whole file names that carry no telling extension. */
const FILE_NAME_LANGUAGES: Readonly<Record<string, CodeLanguageId>> = {
  '.bashrc': 'shell',
  '.zshrc': 'shell',
  '.profile': 'shell',
  '.editorconfig': 'properties',
  '.gitconfig': 'properties',
  '.npmrc': 'properties',
  'cargo.lock': 'toml',
}

/** `.env`, `.env.local`, `.env.production` and friends. */
const ENV_FILE = /^\.env(\..+)?$/

export function codeLanguageForPath(path: string): CodeLanguageId {
  const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase()
  if (ENV_FILE.test(name)) return 'properties'
  const byName = FILE_NAME_LANGUAGES[name]
  if (byName) return byName
  const dot = name.lastIndexOf('.')
  if (dot < 0) return 'plain'
  return EXTENSION_LANGUAGES[name.slice(dot + 1)] ?? 'plain'
}

async function legacyMode(
  load: () => Promise<Parameters<typeof import('@codemirror/language').StreamLanguage.define>[0]>,
): Promise<Extension> {
  const [{ StreamLanguage }, parser] = await Promise.all([import('@codemirror/language'), load()])
  return StreamLanguage.define(parser)
}

const LOADERS: Readonly<Record<Exclude<CodeLanguageId, 'plain'>, () => Promise<Extension>>> = {
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  tsx: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  json: async () => (await import('@codemirror/lang-json')).json(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  toml: () => legacyMode(async () => (await import('@codemirror/legacy-modes/mode/toml')).toml),
  shell: () => legacyMode(async () => (await import('@codemirror/legacy-modes/mode/shell')).shell),
  properties: () =>
    legacyMode(async () => (await import('@codemirror/legacy-modes/mode/properties')).properties),
}

/** The grammar for `language`, or an empty extension for plain text. */
export function loadCodeLanguage(language: CodeLanguageId): Promise<Extension> {
  return language === 'plain' ? Promise.resolve([]) : LOADERS[language]()
}
