import styles from './ModelIcon.module.css'

const FILES = import.meta.glob<string>('../../assets/model-makers/*.svg', {
  eager: true,
  import: 'default',
})

/** Who made a model, by its name. A provider has the mark of the maker it is called after. */
const MAKERS: readonly (readonly [RegExp, string])[] = [
  [/deepseek/i, 'deepseek'],
  [/nemotron|^nvidia$/i, 'nvidia'],
  [/qwen/i, 'qwen'],
  [/kimi/i, 'kimi'],
  [/glm/i, 'zai'],
  [/minimax/i, 'minimax'],
  [/laguna/i, 'poolside'],
  [/inkling/i, 'thinking-machines'],
  [/\bstep\b/i, 'stepfun'],
  [/\bhy\d/i, 'hunyuan'],
  [/\bmuse\b/i, 'meta'],
  [/big pickle|^opencode$/i, 'opencode'],
  [/mimo/i, 'xiaomi'],
  [/solar/i, 'upstage'],
  [/intellect/i, 'prime-intellect'],
  [/\blfm/i, 'liquid'],
  [/gemma|^google$/i, 'google'],
  [/kilo/i, 'kilo'],
  [/openrouter/i, 'openrouter'],
]

/** Marks without a color of their own. They take the color of the text, or they would vanish. */
const MONO = new Set([
  'kilo',
  'kimi',
  'liquid',
  'opencode',
  'prime-intellect',
  'thinking-machines',
  'zai',
])

/** The mark of who made a model, or its first letter when that is not known. */
export function ModelIcon({ name, size = 16 }: { name: string; size?: number }) {
  const maker = MAKERS.find(([pattern]) => pattern.test(name))?.[1] ?? ''
  const file = FILES[`../../assets/model-makers/${maker}.svg`]
  const box = { width: size, height: size }
  if (!file) {
    return (
      <span className={styles.letter} style={box} aria-hidden>
        {name.charAt(0)}
      </span>
    )
  }
  if (MONO.has(maker)) {
    const mask = `url("${file}")`
    return <span className={styles.mono} style={{ ...box, maskImage: mask }} data-maker={maker} />
  }
  return <img src={file} alt="" {...box} draggable={false} data-maker={maker} />
}
